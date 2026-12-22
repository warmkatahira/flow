<?php

namespace App\Http\Controllers\Project;

use App\Enums\TaskActivity;
use App\Events\BoardChanged;
use App\Http\Controllers\Controller;
use App\Http\Controllers\Project\Concerns\RendersTaskDetail;
use App\Models\Task;
use App\Models\TaskChecklist;
use App\Models\TaskChecklistItem;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\View\View;

class TaskChecklistController extends Controller
{
    use RendersTaskDetail;

    public function store(Request $request, Task $task): View
    {
        $this->authorizeDetail($task);

        $attributes = $request->validate([
            'title' => ['required', 'string', 'max:255'],
        ]);

        $checklist = $task->checklists()->make($attributes);
        $checklist->position = (int) $task->checklists()->max('position') + 1;
        $checklist->save();

        return $this->checklistChanged($task);
    }

    public function update(Request $request, TaskChecklist $checklist): View
    {
        $this->authorizeDetail($checklist->task);

        $checklist->update($request->validate([
            'title' => ['required', 'string', 'max:255'],
        ]));

        return $this->checklistChanged($checklist->task, $checklist->wasChanged('title'));
    }

    public function destroy(TaskChecklist $checklist): View
    {
        $this->authorizeDetail($checklist->task);

        $checklist->delete();

        return $this->checklistChanged($checklist->task);
    }

    /**
     * チェックリストの並び順を保存する
     */
    public function reorder(Request $request, Task $task): Response
    {
        $this->authorizeDetail($task);

        $attributes = $request->validate([
            'ids' => ['required', 'array'],
            'ids.*' => ['integer'],
        ]);

        // 他のタスクの id を混ぜられても動かないよう、このタスクのものだけを対象にする
        $checklists = $task->checklists()->whereKey($attributes['ids'])->get()->keyBy('id');

        foreach ($attributes['ids'] as $position => $id) {
            $checklist = $checklists->get($id);

            if ($checklist) {
                $checklist->position = $position;
                $checklist->save();
            }
        }

        BoardChanged::notify($task->project);

        return response()->noContent();
    }

    /**
     * 項目の並び順を保存する（同じタスクのチェックリストをまたいで動かせる）
     *
     * 所属を変えるのは moved だけ。ids は送った人の画面の状態なので、他の人が別の枠へ
     * 動かしたばかりの項目が混ざっていることがあり、それを元へ戻してはいけない。
     */
    public function reorderItems(Request $request, TaskChecklist $checklist): Response
    {
        $task = $checklist->task;

        $this->authorizeDetail($task);

        $attributes = $request->validate([
            'ids' => ['required', 'array'],
            'ids.*' => ['integer'],
            'moved' => ['nullable', 'integer'],
        ]);

        $items = TaskChecklistItem::query()
            ->whereIn('task_checklist_id', $task->checklists()->select('id'))
            ->whereKey($attributes['ids'])
            ->get()
            ->keyBy('id');

        foreach ($attributes['ids'] as $position => $id) {
            $item = $items->get($id);

            if ($item === null) {
                continue;
            }

            if ($id === ($attributes['moved'] ?? null)) {
                $item->task_checklist_id = $checklist->getKey();
            } elseif ($item->task_checklist_id !== $checklist->getKey()) {
                continue;
            }

            $item->position = $position;
            $item->save();
        }

        BoardChanged::notify($task->project);

        return response()->noContent();
    }

    public function storeItem(Request $request, TaskChecklist $checklist): View
    {
        $this->authorizeDetail($checklist->task);

        $attributes = $request->validate([
            'title' => ['required', 'string', 'max:255'],
        ]);

        $item = $checklist->items()->make($attributes);
        $item->position = (int) $checklist->items()->max('position') + 1;
        $item->save();

        return $this->checklistChanged($checklist->task);
    }

    /**
     * チェックの付け外し
     */
    public function toggleItem(TaskChecklistItem $item): View
    {
        $task = $item->checklist->task;

        $this->authorizeDetail($task);

        $item->update(['is_done' => ! $item->is_done]);

        return $this->checklistChanged($task);
    }

    /**
     * 項目名を直す
     */
    public function updateItem(Request $request, TaskChecklistItem $item): View
    {
        $task = $item->checklist->task;

        $this->authorizeDetail($task);

        $item->update($request->validate([
            'title' => ['required', 'string', 'max:255'],
        ]));

        return $this->checklistChanged($task, $item->wasChanged('title'));
    }

    public function destroyItem(TaskChecklistItem $item): View
    {
        $task = $item->checklist->task;

        $this->authorizeDetail($task);

        $item->delete();

        return $this->checklistChanged($task);
    }

    /**
     * 項目の期間を変える。開始日だけ・終了日だけでもよい
     */
    public function periodItem(Request $request, TaskChecklistItem $item): View
    {
        $task = $item->checklist->task;

        $this->authorizeDetail($task);

        $item->update($request->validate([
            'started_on' => ['nullable', 'date'],
            'ended_on' => ['nullable', 'date', ...($request->filled('started_on') ? ['after_or_equal:started_on'] : [])],
        ]));

        return $this->checklistChanged($task, $item->wasChanged(['started_on', 'ended_on']));
    }

    /**
     * 項目の担当者を決める（プロジェクトの参加者から1人）。今の担当者をもう一度選ぶか、空で送ると外す
     */
    public function assignItem(Request $request, TaskChecklistItem $item): View
    {
        $task = $item->checklist->task;

        $this->authorizeDetail($task);

        $attributes = $request->validate([
            'user_id' => ['nullable', 'integer'],
        ]);

        $userId = isset($attributes['user_id']) ? (int) $attributes['user_id'] : null;

        if ($userId !== null && $userId !== $item->assignee_id) {
            $item->assignee_id = $task->project->users()->whereKey($userId)->firstOrFail()->getKey();
        } else {
            $item->assignee_id = null;
        }

        $changed = $item->isDirty('assignee_id');
        $item->save();

        return $this->checklistChanged($task, $changed);
    }

    /**
     * チェックリストが変わったことをフォローしている人へ知らせてから中身を返す（並べ替えは知らせない）
     */
    private function checklistChanged(Task $task, bool $changed = true): View
    {
        if ($changed) {
            $task->recordActivity(auth()->user(), TaskActivity::Checklist);
        }

        return $this->changed($task);
    }
}
