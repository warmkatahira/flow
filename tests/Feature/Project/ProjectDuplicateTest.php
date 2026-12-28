<?php

namespace Tests\Feature\Project;

use App\Enums\HolidayRule;
use App\Enums\ListColor;
use App\Enums\ProjectCopyPart;
use App\Enums\RecurrenceFrequency;
use App\Enums\TaskStatus;
use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ProjectDuplicateTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    private User $member;

    private Project $project;

    private Task $task;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('public');
        Storage::disk('public')->put('project-icons/a.png', 'icon');

        $this->owner = User::factory()->create();
        $this->member = User::factory()->create();
        $this->project = Project::factory()->ownedBy($this->owner)->withMembers($this->member)
            ->create(['name' => '元', 'icon_path' => 'project-icons/a.png']);

        $label = $this->project->labels()->make(['name' => '経理', 'color' => ListColor::Rose->value]);
        $label->position = 0;
        $label->save();

        $list = $this->project->taskLists()->create(['name' => '作業', 'color' => ListColor::Sky->pale(), 'position' => 0]);
        $hidden = $this->project->taskLists()->create(['name' => '隠した', 'color' => ListColor::Sky->pale(), 'position' => 1]);
        $hidden->archive();

        $archived = $this->taskIn($list->id, 'しまった', 1);
        $archived->archive();
        $this->taskIn($hidden->id, '隠したリストの中', 2);

        $this->task = $this->taskIn($list->id, '請求', 3);
        $this->task->update(['description' => '説明文', 'status' => TaskStatus::Done, 'started_on' => '2026-12-01', 'ended_on' => '2026-12-03']);
        $this->task->labels()->attach($label);
        $this->task->assignees()->attach($this->member);
        $this->task->followers()->attach($this->member);

        $checklist = $this->task->checklists()->make(['title' => '手順']);
        $checklist->position = 0;
        $checklist->save();
        $item = $checklist->items()->make(['title' => '確認', 'is_done' => true, 'started_on' => '2026-12-02']);
        $item->position = 0;
        $item->assignee_id = $this->member->id;
        $item->save();

        $recurring = $this->project->recurringTasks()->make([
            'task_list_id' => $list->id,
            'title' => '月次',
            'label_ids' => [$label->id],
            'assignee_ids' => [$this->member->id],
            'follower_ids' => [],
            'checklists' => [['title' => '枠', 'items' => [['title' => '項目', 'assignee_id' => $this->member->id]]]],
            'frequency' => RecurrenceFrequency::Daily,
            'holiday_rule' => HolidayRule::Keep,
            'starts_on' => '2026-11-01',
        ]);
        $recurring->refreshNextRun();
        $recurring->save();
    }

    private function taskIn(int $listId, string $title, int $number): Task
    {
        $task = new Task(['title' => $title, 'task_list_id' => $listId, 'position' => $number]);
        $task->project_id = $this->project->id;
        $task->number = $number;
        $task->save();

        return $task;
    }

    /**
     * @param  list<ProjectCopyPart>  $parts
     */
    private function duplicate(array $parts): Project
    {
        $response = $this->actingAs($this->owner)
            ->post(route('projects.duplicate', $this->project), ['copy_name' => '写し', 'parts' => array_column($parts, 'value')])
            ->assertSessionHasNoErrors();

        $copy = Project::where('name', '写し')->sole();
        $response->assertRedirect(route('projects.show', $copy));

        return $copy;
    }

    public function test_すべて選ぶとまるごと写る(): void
    {
        $copy = $this->duplicate(ProjectCopyPart::cases());

        $this->assertEqualsCanonicalizing(
            [$this->owner->id => 'owner', $this->member->id => 'member'],
            $copy->users->mapWithKeys(fn (User $user) => [$user->id => $user->pivot->role])->all(),
        );
        $this->assertSame(['経理'], $copy->labels->pluck('name')->all());
        $this->assertSame(['作業'], $copy->taskLists->pluck('name')->all());

        // アーカイブ済みは写さず、番号は 1 から振り直す
        $task = $copy->tasks()->sole();
        $this->assertSame(['請求', 1, TaskStatus::Done], [$task->title, $task->number, $task->status]);
        $this->assertSame($this->task->fresh()->description, $task->description);
        $this->assertSame('2026-12-03', $task->ended_on->format('Y-m-d'));
        $this->assertSame($copy->taskLists[0]->id, $task->task_list_id);
        $this->assertSame([$copy->labels[0]->id], $task->labels->modelKeys());
        $this->assertSame([$this->member->id], $task->assignees->modelKeys());
        $this->assertCount(0, $task->followers);
        $this->assertSame($this->owner->id, $task->created_by);

        $item = $task->checklists()->sole()->items()->sole();
        $this->assertTrue($item->is_done);
        $this->assertSame($this->member->id, $item->assignee_id);

        // 二重に作らないよう止まっていて、写した先のリストとタグを指す
        $recurring = $copy->recurringTasks()->sole();
        $this->assertTrue($recurring->isPaused());
        $this->assertSame($copy->taskLists[0]->id, $recurring->task_list_id);
        $this->assertSame([$copy->labels[0]->id], $recurring->label_ids);
        $this->assertSame($this->member->id, $recurring->checklists[0]['items'][0]['assignee_id']);

        // アイコンはファイルごと別になる
        $this->assertNotSame($this->project->icon_path, $copy->icon_path);
        Storage::disk('public')->assertExists([$this->project->icon_path, $copy->icon_path]);

        // 元は変わらない
        $this->assertSame(3, $this->project->tasks()->count());
        $this->assertFalse($this->project->recurringTasks()->sole()->isPaused());
    }

    public function test_何も選ばないと新しく作ったときと同じになる(): void
    {
        $copy = $this->duplicate([]);

        $this->assertSame([$this->owner->id], $copy->users->modelKeys());
        $this->assertSame(['開始前', '進行中', '完了'], $copy->taskLists->pluck('name')->all());
        $this->assertCount(6, $copy->labels);
        $this->assertSame(0, $copy->tasks()->count());
        $this->assertSame(0, $copy->recurringTasks()->count());
    }

    public function test_タスクの中身は選んだものだけ写る(): void
    {
        $copy = $this->duplicate([ProjectCopyPart::Lists, ProjectCopyPart::Tasks, ProjectCopyPart::Checklists]);

        $task = $copy->tasks()->sole();
        $this->assertSame(TaskStatus::Todo, $task->status);
        $this->assertNull($task->started_on);
        $this->assertNull($task->ended_on);
        $this->assertCount(0, $task->labels);
        $this->assertCount(0, $task->assignees);

        $item = $task->checklists()->sole()->items()->sole();
        $this->assertFalse($item->is_done);
        $this->assertNull($item->started_on);
        $this->assertNull($item->assignee_id);
    }

    public function test_前提を選んでいないものは写さない(): void
    {
        $copy = $this->duplicate([ProjectCopyPart::Tasks, ProjectCopyPart::Assignees, ProjectCopyPart::RecurringTasks]);

        $this->assertSame(0, $copy->tasks()->count());
        $this->assertSame(0, $copy->recurringTasks()->count());
    }

    public function test_無効なユーザーは写さない(): void
    {
        $this->member->forceFill(['is_active' => false])->save();

        $copy = $this->duplicate(ProjectCopyPart::cases());

        $this->assertSame([$this->owner->id], $copy->users->modelKeys());
        $this->assertCount(0, $copy->tasks()->sole()->assignees);
        $this->assertSame([], $copy->recurringTasks()->sole()->assignee_ids);
    }

    public function test_オーナー以外と_my_projectとアーカイブ中は複製できない(): void
    {
        $data = ['copy_name' => '写し', 'parts' => []];

        $this->actingAs($this->member)->post(route('projects.duplicate', $this->project), $data)->assertForbidden();
        $this->actingAs(User::factory()->create())->post(route('projects.duplicate', $this->project), $data)->assertNotFound();

        $personal = Project::createPersonalFor($this->owner);
        $this->actingAs($this->owner)->post(route('projects.duplicate', $personal), $data)->assertForbidden();
        $this->get(route('projects.edit', $personal))->assertOk()->assertDontSee('プロジェクトを複製');
        $this->get(route('projects.edit', $this->project))->assertOk()->assertSee('プロジェクトを複製');

        $this->project->archive();
        $this->post(route('projects.duplicate', $this->project), $data)->assertForbidden();

        $this->assertDatabaseMissing('projects', ['name' => '写し']);
    }

    public function test_名前は必須で設定のフォームのエラーとは分ける(): void
    {
        $this->actingAs($this->owner)
            ->from(route('projects.edit', $this->project))
            ->post(route('projects.duplicate', $this->project), ['copy_name' => '', 'parts' => ['unknown']])
            ->assertRedirect(route('projects.edit', $this->project))
            ->assertSessionHasErrorsIn('duplicate', ['copy_name', 'parts.0']);

        $this->get(route('projects.edit', $this->project))->assertOk();
    }
}
