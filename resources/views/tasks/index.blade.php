@php
    // 締切日の選択肢はボードの絞り込み（projects/partials/board-filter.blade.php）と同じ。範囲は app.js の dueRangesFor
    $dueOptions = [
        'past' => '過去',
        'today' => '今日',
        'tomorrow' => '明日',
        'week' => '今週',
        'nextWeek' => '来週',
        'next14' => '今後の14日間',
        'custom' => 'カスタム',
    ];
    $checkClass = 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition hover:bg-slate-100';
@endphp

{{--
    タスク一覧（参加しているプロジェクト全体で、自分が担当者になっているタスク）
    終了日の近い順。行を押すとプロジェクトのボードでそのタスクの詳細が開く
    文字・ステータス・締切日での絞り込みは画面の中で行を隠すだけ（resources/js/app.js の myTaskFilter）
--}}
<x-layouts.app title="タスク一覧">
    <x-slot:header>
        <h1 class="text-lg text-slate-800">タスク一覧</h1>
    </x-slot:header>

    <div x-data="myTaskFilter(@js($filterRows), @js($statusOptions->map->value->values()))" class="px-4 sm:px-6 lg:px-8 py-8">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            {{-- 完了・中止を出すかどうか --}}
            <div class="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-sm">
                @foreach ([['label' => '未完了', 'count' => $openCount, 'all' => false], ['label' => 'すべて', 'count' => $allCount, 'all' => true]] as $tab)
                    <a href="{{ route('my-tasks.index', $tab['all'] ? ['show' => 'all'] : []) }}"
                       @if ($showAll === $tab['all']) aria-current="page" @endif
                       class="rounded-md px-3 py-1 font-medium transition {{ $showAll === $tab['all'] ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800' }}">
                        {{ $tab['label'] }}
                        <span class="ml-0.5 text-xs tabular-nums text-slate-400">{{ $tab['count'] }}</span>
                    </a>
                @endforeach
            </div>

            @if ($tasks->isNotEmpty())
                <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                {{-- ボードの「絞り込み」と同じ見た目。絞り込んでいるかはボタンの色と条件の数で知らせる --}}
                <div class="relative" @click.outside="menuOpen = false" @keydown.escape.window="menuOpen = false">
                    <button type="button" @click="menuOpen = ! menuOpen" :aria-expanded="menuOpen ? 'true' : 'false'"
                            :class="count > 0
                                ? 'border-sky-500 bg-sky-50 text-sky-700 hover:bg-sky-100'
                                : 'border-dashed border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-800'"
                            class="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-2 text-sm transition">
                        <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                            <path fill-rule="evenodd" clip-rule="evenodd" d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 01.628.74v2.288a2.25 2.25 0 01-.659 1.59l-4.682 4.683a2.25 2.25 0 00-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 018 18.25v-5.757a2.25 2.25 0 00-.659-1.591L2.659 6.22A2.25 2.25 0 012 4.629V2.34a.75.75 0 01.628-.74z" />
                        </svg>
                        <span x-text="count > 0 ? '絞り込み中' : '絞り込み'">絞り込み</span>
                        <span x-show="count > 0" x-cloak x-text="count"
                              class="ml-0.5 rounded-full bg-sky-600 px-1.5 text-[11px] leading-4 text-white"></span>
                    </button>

                    <div x-show="menuOpen" x-cloak x-transition
                         class="absolute left-0 top-full z-30 mt-2 grid w-[26rem] max-w-[calc(100vw-2rem)] grid-cols-2 divide-x divide-slate-100 rounded-xl bg-white shadow-xl ring-1 ring-slate-200 sm:left-auto sm:right-0">
                        <div class="p-3">
                            <p class="mb-1 px-2 text-sm text-slate-600">ステータス</p>
                            @foreach ($statusOptions as $status)
                                <button type="button" @click="toggle('statuses', @js($status->value))"
                                        :class="statuses.includes(@js($status->value)) && 'bg-sky-50'"
                                        :aria-pressed="statuses.includes(@js($status->value)) ? 'true' : 'false'"
                                        class="{{ $checkClass }} {{ $status->textClass() }}">
                                    <x-task-status-icon :status="$status" class="h-5 w-5" />
                                    {{ $status->label() }}
                                </button>
                            @endforeach
                        </div>

                        <div class="flex flex-col p-3">
                            <p class="mb-1 px-2 text-sm text-slate-600">締切日</p>
                            @foreach ($dueOptions as $value => $label)
                                <button type="button" @click="toggle('dues', @js($value))"
                                        :class="dues.includes(@js($value)) && 'bg-sky-50 text-sky-600'"
                                        :aria-pressed="dues.includes(@js($value)) ? 'true' : 'false'"
                                        class="{{ $checkClass }} text-slate-700">
                                    {{ $label }}
                                </button>
                            @endforeach

                            <div x-show="dues.includes('custom')" x-cloak class="mt-1 space-y-1 px-2">
                                <input autocomplete="off" type="date" id="my-task-due-from" aria-label="締切日（から）" x-model="from" @change="changed()"
                                       class="block w-full rounded-lg border border-slate-300 px-2 py-1 text-xs focus:border-sky-500 focus:outline-none">
                                <input autocomplete="off" type="date" id="my-task-due-to" aria-label="締切日（まで）" x-model="to" @change="changed()"
                                       class="block w-full rounded-lg border border-slate-300 px-2 py-1 text-xs focus:border-sky-500 focus:outline-none">
                            </div>

                            {{-- 絞り込んでいないときは押せない --}}
                            <button type="button" @click="clear()" :disabled="count === 0"
                                    class="group mt-3 inline-flex items-center gap-1.5 self-end rounded-full bg-rose-50 py-1 pl-1.5 pr-3 text-xs text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-500 hover:text-white hover:ring-rose-500 disabled:cursor-default disabled:bg-slate-50 disabled:text-slate-300 disabled:ring-slate-200">
                                <svg class="h-4 w-4 transition-transform duration-300 group-enabled:group-hover:rotate-90" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                    <path fill-rule="evenodd" clip-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z" />
                                </svg>
                                条件をクリア
                            </button>
                        </div>
                    </div>
                </div>

                <div class="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
                    <svg class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path fill-rule="evenodd" clip-rule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" />
                    </svg>
                    <input autocomplete="off" type="search" id="my-task-query" x-model="query" placeholder="タスク名・プロジェクト名で絞り込み"
                           class="block w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30">
                </div>
                </div>
            @endif
        </div>

        @if ($tasks->isEmpty())
            <div class="rounded-xl bg-white px-6 py-12 text-center shadow-sm">
                <p class="text-sm text-slate-500">
                    {{ $showAll ? '担当しているタスクはありません。' : '担当している未完了のタスクはありません。' }}
                </p>
                <p class="mt-1 text-xs text-slate-400">タスクの詳細で担当者に自分を入れると、ここに並びます。</p>
            </div>
        @else
            <div class="overflow-hidden rounded-xl bg-white shadow-sm">
                <table class="w-full table-fixed text-sm">
                    <thead class="border-b border-slate-100 bg-slate-50 text-left text-xs text-slate-500">
                        <tr>
                            <th class="px-4 py-2.5">タスク</th>
                            <th class="hidden w-1/4 px-4 py-2.5 md:table-cell">プロジェクト</th>
                            <th class="hidden w-36 px-4 py-2.5 lg:table-cell">リスト</th>
                            <th class="w-24 px-4 py-2.5">ステータス</th>
                            <th class="hidden w-36 px-4 py-2.5 sm:table-cell">期間</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        @foreach ($tasks as $task)
                            @php
                                $url = route('projects.show', [$task->project, 'task' => $task->getKey()]);
                            @endphp
                            {{-- 行のどこを押しても開くよう、タスク名のリンクを行いっぱいに広げる --}}
                            <tr x-show="matches(rows[{{ $loop->index }}])" data-my-task="{{ $task->id }}"
                                class="relative align-top transition-colors hover:bg-sky-50">
                                <td class="px-4 py-3">
                                    <a href="{{ $url }}" class="block break-words text-slate-800 after:absolute after:inset-0 hover:text-sky-700">
                                        <span class="mr-1 text-xs text-slate-400">#{{ $task->number }}</span>{{ $task->title }}
                                    </a>
                                    @if ($task->labels->isNotEmpty())
                                        <div class="mt-1.5 flex flex-wrap gap-1">
                                            @foreach ($task->labels as $label)
                                                <span class="inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 text-slate-700"
                                                      style="background-color: {{ $label->color }}1f">
                                                    <span class="h-2 w-2 shrink-0 rounded-full" style="background-color: {{ $label->color }}"></span>
                                                    <span class="truncate">{{ $label->name }}</span>
                                                </span>
                                            @endforeach
                                        </div>
                                    @endif
                                    {{-- 狭い画面では隠れる列の中身をここに出す --}}
                                    <p class="mt-1 truncate text-xs text-slate-500 md:hidden">{{ $task->project->name }}</p>
                                    <x-due-chip :task="$task" />
                                </td>
                                <td class="hidden px-4 py-3 md:table-cell">
                                    <div class="flex min-w-0 items-center gap-2">
                                        <x-project-icon :project="$task->project" size="xs" />
                                        <span class="truncate text-slate-700" title="{{ $task->project->name }}">{{ $task->project->name }}</span>
                                    </div>
                                </td>
                                <td class="hidden px-4 py-3 lg:table-cell">
                                    <div class="flex min-w-0 items-center gap-2">
                                        <span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background-color: {{ $task->list->color }}"></span>
                                        <span class="truncate text-slate-700" title="{{ $task->list->name }}">{{ $task->list->name }}</span>
                                    </div>
                                </td>
                                <td class="px-4 py-3">
                                    <span class="inline-flex items-center gap-1 text-xs font-medium {{ $task->status->textClass() }}">
                                        <x-task-status-icon :status="$task->status" class="h-4 w-4" />
                                        {{ $task->status->label() }}
                                    </span>
                                </td>
                                <td class="hidden px-4 py-3 text-xs tabular-nums text-slate-600 sm:table-cell">
                                    @if ($task->started_on || $task->ended_on)
                                        {{ $task->periodLabel() }}
                                    @else
                                        <span class="text-slate-400">なし</span>
                                    @endif
                                </td>
                            </tr>
                        @endforeach
                    </tbody>
                </table>

                {{-- 文字や条件で全部隠れたとき --}}
                <div x-show="hitCount === 0" x-cloak class="px-6 py-10 text-center text-sm text-slate-500">
                    条件に合うタスクはありません。
                    <button type="button" x-show="count > 0" @click="clear()" class="ml-1 text-sky-600 hover:underline">絞り込みを外す</button>
                </div>
            </div>
        @endif
    </div>
</x-layouts.app>
