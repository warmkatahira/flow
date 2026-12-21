<?php

namespace Tests\Feature\User;

use App\Enums\UserRole;
use App\Models\User;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use RuntimeException;
use Tests\TestCase;

class UserSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_パスワードが未設定ならユーザーを作らずに止まる(): void
    {
        $this->app['env'] = 'production';
        config(['flow.test_account.password' => null]);

        try {
            (new UserSeeder)->run();
            $this->fail('エラーで止まるはず');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('FLOW_TEST_ACCOUNT_PASSWORD', $e->getMessage());
        }

        $this->assertSame(0, User::count());
    }

    public function test_本番では設定したパスワードのシステム管理者だけを作る(): void
    {
        $this->app['env'] = 'production';
        config([
            'flow.test_account.email' => 'owner@example.com',
            'flow.test_account.password' => 'secret-for-test',
        ]);

        (new UserSeeder)->run();

        $user = User::sole();
        $this->assertSame('owner@example.com', $user->email);
        $this->assertSame(UserRole::SystemAdmin, $user->role);
        $this->assertTrue(Hash::check('secret-for-test', $user->password));
    }
}
