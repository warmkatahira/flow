<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * コメントの添付ファイル
 *
 * 参加していない人に見せないよう公開ディスクには置かず、TaskCommentAttachmentController を通して渡す。
 * 値はどれもサーバーが決めるので、fillable には何も載せない。
 */
class TaskCommentAttachment extends Model
{
    public const DISK = 'local';

    /** 1つのコメントに付けられる数 */
    public const MAX_FILES = 10;

    /** 1ファイルの上限（KB） */
    public const MAX_KILOBYTES = 10240;

    /**
     * 画面の中にそのまま出す画像。SVG はスクリプトを含められるので、ここに入れずダウンロードさせる
     */
    private const INLINE_IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

    /**
     * @return BelongsTo<TaskComment, $this>
     */
    public function comment(): BelongsTo
    {
        return $this->belongsTo(TaskComment::class, 'task_comment_id');
    }

    /**
     * 中身を返す。画像と PDF はブラウザで開き（$download なら保存させる）、それ以外は必ずダウンロードさせる
     *
     * 見てよいかは呼ぶ側で確かめる（参加者の入口と、システム管理者の閲覧の入口がある）。
     */
    public function toDownloadResponse(bool $download = false): StreamedResponse
    {
        $disk = Storage::disk(self::DISK);

        abort_unless($disk->exists($this->path), 404);

        $inline = $this->isPreviewable() && ! $download;

        return $disk->response($this->path, $this->name, [
            'Content-Type' => $this->isPreviewable() ? $this->mime_type : 'application/octet-stream',
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, max-age=3600',
        ], $inline ? 'inline' : 'attachment');
    }

    /**
     * タスクごとのフォルダ（タスクを消すときにまとめて消す）
     */
    public static function directoryFor(int $taskId): string
    {
        return "comment-attachments/{$taskId}";
    }

    /**
     * ファイルを保存して、コメントに付ける
     */
    public static function storeFor(TaskComment $comment, UploadedFile $file): self
    {
        $attachment = new self;
        $attachment->task_comment_id = $comment->getKey();
        $attachment->name = mb_strimwidth($file->getClientOriginalName(), 0, 255);
        $attachment->path = $file->store(self::directoryFor($comment->task_id), self::DISK);
        $attachment->mime_type = $file->getMimeType() ?? 'application/octet-stream';
        $attachment->size = $file->getSize();
        $attachment->save();

        return $attachment;
    }

    public function isInlineImage(): bool
    {
        return in_array($this->mime_type, self::INLINE_IMAGES, true);
    }

    /**
     * PDF は画面の中でプレビューする（ブラウザの PDF ビューアはスクリプトを動かさない）
     */
    public function isPdf(): bool
    {
        return $this->mime_type === 'application/pdf';
    }

    /**
     * ブラウザで開いて見せられるか（それ以外は必ずダウンロードさせる）
     */
    public function isPreviewable(): bool
    {
        return $this->isInlineImage() || $this->isPdf();
    }

    /**
     * 「1.5 MB」の形にする
     *
     * Number::fileSize() は PHP の intl 拡張がないと例外になり、本番に入っていなかった（2026-12-22 に
     * 添付のあるタスクとプロジェクトが 500 で開けなくなった）。拡張に頼らずに組み立てる。
     */
    public function humanSize(): string
    {
        $units = ['B', 'KB', 'MB', 'GB', 'TB'];
        $size = (float) $this->size;
        $unit = 0;

        while ($size >= 1024 && $unit < count($units) - 1) {
            $size /= 1024;
            $unit++;
        }

        // 小数は1桁まで。「2.0」は「2」にする
        $number = number_format($size, 1);
        $number = str_ends_with($number, '.0') ? substr($number, 0, -2) : $number;

        return "{$number} {$units[$unit]}";
    }

    public function deleteFile(): void
    {
        Storage::disk(self::DISK)->delete($this->path);
    }
}
