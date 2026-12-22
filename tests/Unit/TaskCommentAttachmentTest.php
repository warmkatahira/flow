<?php

namespace Tests\Unit;

use App\Models\TaskCommentAttachment;
use PHPUnit\Framework\TestCase;

class TaskCommentAttachmentTest extends TestCase
{
    /**
     * 本番には PHP の intl 拡張がないので、それに頼らずに出せること
     */
    public function test_大きさを単位付きで出す(): void
    {
        $cases = [
            0 => '0 B',
            512 => '512 B',
            1023 => '1,023 B',
            1024 => '1 KB',
            1536 => '1.5 KB',
            2 * 1024 * 1024 => '2 MB',
            (int) (10.25 * 1024 * 1024) => '10.3 MB',
            3 * 1024 * 1024 * 1024 => '3 GB',
        ];

        foreach ($cases as $bytes => $expected) {
            $attachment = new TaskCommentAttachment;
            $attachment->size = $bytes;

            $this->assertSame($expected, $attachment->humanSize(), "{$bytes} バイト");
        }
    }
}
