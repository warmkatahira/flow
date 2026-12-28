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
    case Archived = 'archived';
    case Tasks = 'tasks';
    case Progress = 'progress';
    case Periods = 'periods';
    case Assignees = 'assignees';
    case Follows = 'follows';
    case Comments = 'comments';
    case Attachments = 'attachments';
    case Checklists = 'checklists';
    case RecurringTasks = 'recurring_tasks';

    public function label(): string
    {
        return match ($this) {
            self::Members => '参加者',
            self::Labels => 'タグ',
            self::Lists => 'リスト',
            self::Archived => 'アーカイブ済み',
            self::Tasks => 'タスク',
            self::Progress => '進み具合',
            self::Periods => '期間',
            self::Assignees => '担当者',
            self::Follows => 'フォロー',
            self::Comments => 'コメント',
            self::Attachments => '添付ファイル',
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
            self::Archived => 'リストとタスクを、アーカイブしたまま写します。',
            self::Tasks => 'タイトルと説明を写します。',
            self::Progress => 'ステータスとチェック。外すとすべて未着手に戻します。',
            self::Periods => '開始日と終了日。チェックリストの項目も含みます。',
            self::Assignees => 'チェックリストの項目も含みます。「参加者」も必要です。',
            self::Follows => 'フォローしている人。「参加者」も必要です。',
            self::Comments => '投稿者・日時・リアクションも写します。通知は送りません。',
            self::Attachments => 'コメントに付いたファイル。「コメント」も必要です。',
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
            self::Tasks, self::Archived, self::RecurringTasks => [self::Lists],
            self::Progress, self::Periods, self::Checklists, self::Comments => [self::Tasks],
            self::Assignees, self::Follows => [self::Tasks, self::Members],
            self::Attachments => [self::Tasks, self::Comments],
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
        return ! in_array($this, [self::Archived, self::Follows, self::Comments, self::Attachments, self::RecurringTasks], true);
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
