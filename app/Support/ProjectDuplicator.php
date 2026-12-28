<?php

namespace App\Support;

use App\Enums\ProjectCopyPart;
use App\Enums\ProjectRole;
use App\Enums\TaskStatus;
use App\Models\Project;
use App\Models\Task;
use App\Models\TaskComment;
use App\Models\TaskCommentAttachment;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * プロジェクトを、選んだ範囲だけ写して複製する
 *
 * 写しても通知は送らない。メンションの記録は、ベルの一覧に同じものが二重に並ぶので写さない（本文の文字は残る）。
 */
class ProjectDuplicator
{
    /**
     * 元の id => 写した先の id
     *
     * @var array<int, int>
     */
    private array $labelIds = [];

    /** @var array<int, int> */
    private array $listIds = [];

    /** @var list<array{0: string, 1: string}> 写したファイルの [ディスク, パス]。失敗したときに消す */
    private array $copiedFiles = [];

    /** @var Collection<int, int> 複製先の参加者 */
    private Collection $participants;

    /**
     * @param  list<ProjectCopyPart>  $parts
     */
    public function __construct(
        private readonly Project $source,
        private readonly User $actor,
        private readonly array $parts,
    ) {}

    public function duplicate(string $name): Project
    {
        try {
            return $this->copyProject($name);
        } catch (Throwable $e) {
            // DB は巻き戻るが、写したファイルは残ってしまうので消す
            foreach ($this->copiedFiles as [$disk, $path]) {
                Storage::disk($disk)->delete($path);
            }

            throw $e;
        }
    }

    private function copyProject(string $name): Project
    {
        return DB::transaction(function () use ($name) {
            $copy = Project::create(['name' => $name]);

            $this->copyMembers($copy);
            $this->copyLabels($copy);
            $this->copyLists($copy);

            if ($this->copies(ProjectCopyPart::Tasks)) {
                $this->copyTasks($copy);
            }

            if ($this->copies(ProjectCopyPart::RecurringTasks)) {
                $this->copyRecurringTasks($copy);
            }

            $copy->update(['icon_path' => $this->copyIcon()]);

            return $copy;
        });
    }

    private function copies(ProjectCopyPart $part): bool
    {
        return in_array($part, $this->parts, true);
    }

    /**
     * 複製した人は必ずオーナーになる。無効なユーザーは、新しく作るときも選べないので写さない
     */
    private function copyMembers(Project $copy): void
    {
        $members = [];

        if ($this->copies(ProjectCopyPart::Members)) {
            foreach ($this->source->users()->where('is_active', true)->get() as $user) {
                $members[$user->getKey()] = ['role' => $user->pivot->role];
            }
        }

        $members[$this->actor->getKey()] = ['role' => ProjectRole::Owner->value];

        $copy->users()->sync($members);
        $this->participants = collect(array_keys($members));
    }

    private function copyLabels(Project $copy): void
    {
        if (! $this->copies(ProjectCopyPart::Labels)) {
            $copy->createDefaultLabels();

            return;
        }

        foreach ($this->source->labels()->get() as $label) {
            $labelCopy = $label->replicate();
            $labelCopy->project_id = $copy->getKey();
            $labelCopy->save();

            $this->labelIds[$label->getKey()] = $labelCopy->getKey();
        }
    }

    private function copyLists(Project $copy): void
    {
        if (! $this->copies(ProjectCopyPart::Lists)) {
            $copy->createDefaultTaskLists();

            return;
        }

        foreach ($this->source->taskLists()->when(! $this->copies(ProjectCopyPart::Archived), fn ($query) => $query->active())->get() as $list) {
            $listCopy = $list->replicate();
            $listCopy->project_id = $copy->getKey();
            $listCopy->save();

            $this->listIds[$list->getKey()] = $listCopy->getKey();
        }
    }

    private function copyTasks(Project $copy): void
    {
        $tasks = $this->source->tasks()
            ->when(! $this->copies(ProjectCopyPart::Archived), fn ($query) => $query->active())
            ->whereIn('task_list_id', array_keys($this->listIds))
            ->with(['labels', 'assignees', 'followers', 'checklists.items'])
            ->orderBy('number')
            ->get();

        // 写さなかったタスクの分の番号が抜けないよう、元の順のまま 1 から振り直す
        $number = 1;

        foreach ($tasks as $task) {
            $taskCopy = $task->replicate();
            $taskCopy->project_id = $copy->getKey();
            $taskCopy->task_list_id = $this->listIds[$task->task_list_id];
            $taskCopy->number = $number++;
            $taskCopy->recurring_task_id = null;
            $taskCopy->created_by = $this->actor->getKey();
            $taskCopy->updated_by = $this->actor->getKey();

            if (! $this->copies(ProjectCopyPart::Progress)) {
                $taskCopy->status = TaskStatus::Todo;
            }

            if (! $this->copies(ProjectCopyPart::Periods)) {
                $taskCopy->started_on = null;
                $taskCopy->ended_on = null;
            }

            $taskCopy->save();
            $taskCopy->labels()->sync($this->mapLabels($task->labels->modelKeys()));

            if ($this->copies(ProjectCopyPart::Assignees)) {
                $taskCopy->assignees()->sync($this->participants->intersect($task->assignees->modelKeys()));
            }

            if ($this->copies(ProjectCopyPart::Checklists)) {
                $this->copyChecklists($task, $taskCopy);
            }

            if ($this->copies(ProjectCopyPart::Follows)) {
                $taskCopy->followers()->sync($this->participants->intersect($task->followers->modelKeys()));
            }

            if ($this->copies(ProjectCopyPart::Comments)) {
                $this->copyComments($task, $taskCopy);
            }
        }
    }

    private function copyChecklists(Task $task, Task $taskCopy): void
    {
        foreach ($task->checklists as $checklist) {
            $checklistCopy = $checklist->replicate();
            $checklistCopy->task_id = $taskCopy->getKey();
            $checklistCopy->save();

            foreach ($checklist->items as $item) {
                $itemCopy = $item->replicate();
                $itemCopy->task_checklist_id = $checklistCopy->getKey();

                if (! $this->copies(ProjectCopyPart::Progress)) {
                    $itemCopy->is_done = false;
                }

                if (! $this->copies(ProjectCopyPart::Periods)) {
                    $itemCopy->started_on = null;
                    $itemCopy->ended_on = null;
                }

                if (! $this->copies(ProjectCopyPart::Assignees) || ! $this->participants->contains($item->assignee_id)) {
                    $itemCopy->assignee_id = null;
                }

                $itemCopy->save();
            }
        }
    }

    /**
     * 投稿者と日時はそのまま写す
     */
    private function copyComments(Task $task, Task $taskCopy): void
    {
        foreach ($task->comments()->with(['attachments', 'reactions'])->reorder('id')->get() as $comment) {
            $attachments = $this->copies(ProjectCopyPart::Attachments) ? $comment->attachments : collect();

            // ファイルだけのコメントは、ファイルを写さないと中身が何もなくなる
            if ($attachments->isEmpty() && trim($comment->bodyText()) === '') {
                continue;
            }

            $commentCopy = $comment->replicate();
            $commentCopy->task_id = $taskCopy->getKey();
            $commentCopy->created_at = $comment->created_at;
            $commentCopy->updated_at = $comment->updated_at;
            $commentCopy->save();

            foreach ($comment->reactions as $reaction) {
                $reactionCopy = $reaction->replicate();
                $reactionCopy->task_comment_id = $commentCopy->getKey();
                $reactionCopy->save();
            }

            foreach ($attachments as $attachment) {
                $this->copyAttachment($attachment, $commentCopy);
            }
        }
    }

    /**
     * 片方を消しても、もう片方で開けるように、ファイルごと写す
     */
    private function copyAttachment(TaskCommentAttachment $attachment, TaskComment $commentCopy): void
    {
        $attachmentCopy = $attachment->replicate();
        $attachmentCopy->task_comment_id = $commentCopy->getKey();
        $attachmentCopy->created_at = $attachment->created_at;
        $attachmentCopy->updated_at = $attachment->updated_at;

        // 元のファイルがもうないときは、元と同じく「開けない添付」として写す
        if (Storage::disk(TaskCommentAttachment::DISK)->exists($attachment->path)) {
            $attachmentCopy->path = $this->copyFile(
                TaskCommentAttachment::DISK,
                $attachment->path,
                TaskCommentAttachment::directoryFor($commentCopy->task_id),
            );
        }

        $attachmentCopy->save();
    }

    /**
     * 両方のプロジェクトで二重にタスクを作らないよう、止めた状態で写す（再開すると、止めていた間の回は飛ばす）
     */
    private function copyRecurringTasks(Project $copy): void
    {
        foreach ($this->source->recurringTasks()->orderBy('id')->get() as $recurring) {
            $recurringCopy = $recurring->replicate();
            $recurringCopy->project_id = $copy->getKey();
            // アーカイブ済みのリストを写していなければ null になり、作るときに先頭のリストへ入る
            $recurringCopy->task_list_id = $this->listIds[$recurring->task_list_id] ?? null;
            $recurringCopy->label_ids = $this->mapLabels($recurring->label_ids ?? []);
            $recurringCopy->assignee_ids = $this->onlyParticipants($recurring->assignee_ids ?? []);
            $recurringCopy->follower_ids = $this->onlyParticipants($recurring->follower_ids ?? []);
            $recurringCopy->checklists = array_map(fn (array $checklist) => [
                ...$checklist,
                'items' => array_map(fn (array $item) => [
                    ...$item,
                    'assignee_id' => $this->onlyParticipants([$item['assignee_id'] ?? 0])[0] ?? null,
                ], $checklist['items'] ?? []),
            ], $recurring->checklists ?? []);
            $recurringCopy->paused_at = now();
            $recurringCopy->created_by = $this->actor->getKey();
            $recurringCopy->updated_by = $this->actor->getKey();
            $recurringCopy->save();
        }
    }

    /**
     * 片方を消しても、もう片方の画像が消えないように、ファイルごと写す
     */
    private function copyIcon(): ?string
    {
        $path = $this->source->icon_path;

        return $path && Storage::disk('public')->exists($path)
            ? $this->copyFile('public', $path, 'project-icons')
            : null;
    }

    /**
     * 同じディスクの $directory に、新しい名前で写す
     */
    private function copyFile(string $disk, string $path, string $directory): string
    {
        $extension = pathinfo($path, PATHINFO_EXTENSION);
        $copyPath = $directory.'/'.Str::random(40).($extension === '' ? '' : ".{$extension}");

        // 途中まで書いて失敗したものも消せるよう、写す前に控える
        $this->copiedFiles[] = [$disk, $copyPath];

        if (! Storage::disk($disk)->copy($path, $copyPath)) {
            throw new RuntimeException("ファイルを写せませんでした: {$path}");
        }

        return $copyPath;
    }

    /**
     * @param  array<int, int|string>  $ids
     * @return list<int>
     */
    private function mapLabels(array $ids): array
    {
        return collect($ids)->map(fn ($id) => $this->labelIds[(int) $id] ?? null)->filter()->values()->all();
    }

    /**
     * @param  array<int, int|string|null>  $ids
     * @return list<int>
     */
    private function onlyParticipants(array $ids): array
    {
        return collect($ids)->map(fn ($id) => (int) $id)->intersect($this->participants)->values()->all();
    }
}
