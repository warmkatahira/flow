<?php

namespace App\Enums;

/**
 * プロジェクトを複製するときに、写すかどうかを選べるもの
 */
enum ProjectCopyPart: string
{
    case Members = 'members';
    case Labels = 'labels';
    case Lists = 'lists';
    case Tasks = 'tasks';
    case Progress = 'progress';
    case Periods = 'periods';
    case Assignees = 'assignees';
    case Checklists = 'checklists';
    case RecurringTasks = 'recurring_tasks';

    public function label(): string
    {
        return match ($this) {
            self::Members => '参加者',
            self::Labels => 'タグ',
            self::Lists => 'リスト',
            self::Tasks => 'タスク',
            self::Progress => '進み具合',
            self::Periods => '期間',
            self::Assignees => '担当者',
            self::Checklists => 'チェックリスト',
            self::RecurringTasks => '定期タスク',
        };
    }

    public function description(): string
    {
        return match ($this) {
            self::Members => '権限も同じにします。外すと自分だけになります。',
            self::Labels => '外すと、最初から入っているタグだけになります。',
            self::Lists => '外すと、開始前・進行中・完了の3つになります。',
            self::Tasks => 'タイトルと説明を写します。',
            self::Progress => 'ステータスとチェック。外すとすべて未着手に戻します。',
            self::Periods => '開始日と終了日。チェックリストの項目も含みます。',
            self::Assignees => 'チェックリストの項目も含みます。「参加者」も写すときだけ選べます。',
            self::Checklists => '枠と項目を写します。',
            self::RecurringTasks => '二重に作られないよう、一時停止の状態で写します。',
        };
    }

    /**
     * 一緒に写さないと成り立たないもの
     *
     * @return list<self>
     */
    public function requires(): array
    {
        return match ($this) {
            self::Tasks, self::RecurringTasks => [self::Lists],
            self::Progress, self::Periods, self::Checklists => [self::Tasks],
            self::Assignees => [self::Tasks, self::Members],
            default => [],
        };
    }

    /**
     * タスクの中身か（画面ではタスクの下に字下げして出す）
     */
    public function isTaskDetail(): bool
    {
        return in_array(self::Tasks, $this->requires(), true);
    }

    /**
     * 最初からチェックを入れておくか
     */
    public function isDefault(): bool
    {
        return $this !== self::RecurringTasks;
    }

    /**
     * 選ばれたもののうち、必要なものが揃っているものだけを残す
     *
     * @param  array<int, string>  $values
     * @return list<self>
     */
    public static function resolve(array $values): array
    {
        return array_values(array_filter(self::cases(), fn (self $part) => $part->isSelectedIn($values)));
    }

    /**
     * @param  array<int, string>  $values
     */
    private function isSelectedIn(array $values): bool
    {
        foreach ($this->requires() as $required) {
            if (! $required->isSelectedIn($values)) {
                return false;
            }
        }

        return in_array($this->value, $values, true);
    }
}
