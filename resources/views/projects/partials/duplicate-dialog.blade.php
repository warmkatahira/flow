@php
    use App\Enums\ProjectCopyPart;

    // 入力エラーで戻ってきたときは、選んでいた範囲のまま開き直す
    $failed = $errors->duplicate->any();
    $oldParts = (array) old('parts', []);
    $parts = collect(ProjectCopyPart::cases());
@endphp

{{-- プロジェクトの複製。写す範囲をポップアップで選ぶ（選べるものと前提は App\Enums\ProjectCopyPart） --}}
<div class="mt-6 rounded-xl bg-white px-6 py-5 shadow-sm"
     x-data="{
        chosen: @js($parts->mapWithKeys(fn ($part) => [$part->value => $failed ? in_array($part->value, $oldParts, true) : $part->isDefault()])),
        requires: @js($parts->mapWithKeys(fn ($part) => [$part->value => array_column($part->requires(), 'value')])),
        sending: false,
        available(key) { return this.requires[key].every((required) => this.has(required)) },
        {{-- 前提を外すと一緒に外れ、戻すと元の選択に戻る --}}
        has(key) { return this.chosen[key] && this.available(key) },
     }"
     @if ($failed) x-init="$refs.dialog.showModal()" @endif>
    <h2 class="text-sm text-slate-800">プロジェクトを複製</h2>
    <p class="mt-1 text-xs text-slate-500">
        このプロジェクトを元に、新しいプロジェクトを作ります。どこまで複製するかを選べます。
    </p>
    <button type="button" @click="$refs.dialog.showModal()"
            class="mt-3 inline-flex items-center justify-center rounded-lg bg-sky-600 px-4 py-2 text-sm text-white transition hover:bg-sky-700">
        複製する
    </button>

    <dialog x-ref="dialog" @click.self="$refs.dialog.close()"
            class="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white shadow-xl backdrop:bg-slate-900/40">
        <form autocomplete="off" method="POST" action="{{ route('projects.duplicate', $project) }}" class="relative space-y-5 p-8"
              @submit="sending = true" @pageshow.window="sending = false">
            @csrf

            <h2 class="text-center text-lg text-slate-700">プロジェクトを複製</h2>

            <button type="button" @click="$refs.dialog.close()" aria-label="閉じる"
                    class="absolute right-4 top-4 rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100">
                <svg class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                    <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                </svg>
            </button>

            <div>
                <label for="copy-name" class="block text-sm text-slate-600">新しいプロジェクト名</label>
                <input autocomplete="off" id="copy-name" type="text" name="copy_name" required maxlength="255" autofocus
                       value="{{ old('copy_name', mb_substr($project->name, 0, 250).' のコピー') }}"
                       class="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:ring-2 focus:ring-sky-500/30 focus:outline-none">
                <x-input-error :messages="$errors->duplicate->get('copy_name')" />
            </div>

            <fieldset>
                <legend class="mb-2 text-sm text-slate-600">複製する範囲</legend>
                <div class="space-y-0.5 rounded-xl border border-slate-200 p-2">
                    @foreach ($parts as $part)
                        <label @class(['relative flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 transition hover:bg-slate-50', 'ml-8' => $part->isTaskDetail()])
                               :class="available('{{ $part->value }}') || 'pointer-events-none opacity-40'">
                            <input autocomplete="off" type="checkbox" name="parts[]" value="{{ $part->value }}" class="peer sr-only"
                                   :checked="has('{{ $part->value }}')" :disabled="! available('{{ $part->value }}')"
                                   @change="chosen['{{ $part->value }}'] = $event.target.checked">
                            <x-check-mark />
                            <span class="min-w-0">
                                <span class="block text-sm text-slate-800">{{ $part->label() }}</span>
                                <span class="block text-xs text-slate-500">{{ $part->description() }}</span>
                            </span>
                        </label>
                    @endforeach
                </div>
                <x-input-error :messages="$errors->duplicate->get('parts.*') ? '複製する範囲を選び直してください。' : null" />
                <p class="mt-2 text-xs text-slate-500">
                    コメント・添付ファイル・フォローと、アーカイブ済みのリスト・タスクは複製しません。
                </p>
            </fieldset>

            <div class="flex justify-center gap-6 pt-3">
                <button type="button" @click="$refs.dialog.close()"
                        class="w-40 rounded-lg bg-sky-50 py-2.5 text-sm text-sky-600 transition hover:bg-sky-100">
                    キャンセル
                </button>
                <button type="submit" :disabled="sending"
                        class="w-40 rounded-lg bg-sky-500 py-2.5 text-sm text-white transition hover:bg-sky-600 disabled:opacity-50">
                    複製
                </button>
            </div>
        </form>
    </dialog>
</div>
