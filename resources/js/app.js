import collapse from '@alpinejs/collapse';
import Alpine from 'alpinejs';
import Sortable, { MultiDrag } from 'sortablejs';
import './echo';
import './rich-text';
import './image-cropper';

Sortable.mount(new MultiDrag());

/**
 * カンバンのドラッグ＆ドロップ
 *
 * 並べ替えた結果だけをサーバーへ送る。画面は Sortable が動かしたそのままにして、
 * 保存に失敗したときだけ読み込み直す。
 */
let pendingWrites = 0;

const post = (url, body) => {
    pendingWrites += 1;

    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content ?? '',
            // 自分の操作の通知が自分へ返ってこないようにする
            'X-Socket-ID': window.Echo.socketId() ?? '',
            Accept: 'application/json',
        },
        body: JSON.stringify(body),
    }).then((response) => {
        if (! response.ok) {
            throw new Error(response.statusText);
        }
    }).finally(() => {
        pendingWrites -= 1;
    });
};

const idsOf = (container, attribute) =>
    [...container.querySelectorAll(`[${attribute}]`)].map((element) => Number(element.getAttribute(attribute)));

/**
 * 1つの入れ物の中だけを並べ替える汎用版（グループ管理などで使う）
 */
Alpine.directive('sortable', (element, { expression }, { evaluate }) => {
    const { url, attribute = 'data-id', handle = null } = evaluate(expression);

    Sortable.create(element, {
        animation: 150,
        handle,
        draggable: `[${attribute}]`,
        onEnd: () => post(url, { ids: idsOf(element, attribute) }).catch(() => location.reload()),
    });
});

/**
 * 1行で書くことが多いが、途中で改行もできる入力欄（textarea に付ける）
 *
 * Enter は改行しない。Shift+Enter で改行する。.submit を付けると Enter でそのフォームを送る。
 * 日本語の変換を確定する Enter では何もしない。高さは中身に合わせて伸び縮みする。
 */
Alpine.directive('multiline', (element, { modifiers }, { cleanup }) => {
    const fit = () => {
        element.style.height = 'auto';
        element.style.height = `${element.scrollHeight}px`;
    };

    const keydown = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) {
            return;
        }

        event.preventDefault();

        if (modifiers.includes('submit')) {
            element.form?.requestSubmit();
        }
    };

    element.addEventListener('input', fit);
    // 隠れている間は高さを測れないので、出てきてフォーカスしたときにも合わせる
    element.addEventListener('focus', fit);
    element.addEventListener('keydown', keydown);
    // x-model が値を入れた後に合わせる
    requestAnimationFrame(fit);

    cleanup(() => {
        element.removeEventListener('input', fit);
        element.removeEventListener('focus', fit);
        element.removeEventListener('keydown', keydown);
    });
});

/**
 * 何もないところを掴んで横へドラッグするとスクロールする（マウスだけ。タッチは元からできる）
 *
 * カードや見出しのドラッグは並べ替えに使うので、ここでは触らない。
 */
Alpine.directive('drag-scroll', (element) => {
    const ignored = 'article, [data-list-handle], a, button, input, textarea, select, label, form';
    let startX = 0;
    let startScrollLeft = 0;

    const overflows = () => element.scrollWidth > element.clientWidth;
    const panning = () => 'panning' in element.dataset;
    // スクロールバーの上でも押した先はこの要素やリストになるので、位置で見分ける
    const onScrollbar = ({ target, clientX, clientY }) => clientY > element.getBoundingClientRect().top + element.clientHeight
        || (target.clientWidth > 0 && clientX > target.getBoundingClientRect().left + target.clientWidth);

    element.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'mouse' || event.button !== 0 || ! overflows()
            || event.target.closest(ignored) || onScrollbar(event)) {
            return;
        }

        startX = event.clientX;
        startScrollLeft = element.scrollLeft;
        element.dataset.panning = '';
        element.style.cursor = 'grabbing';
        element.style.userSelect = 'none';
        element.setPointerCapture(event.pointerId);
    });

    element.addEventListener('pointermove', (event) => {
        if (panning()) {
            element.scrollLeft = startScrollLeft - (event.clientX - startX);

            return;
        }

        element.style.cursor = overflows() && ! event.target.closest(ignored) && ! onScrollbar(event) ? 'grab' : '';
    });

    element.addEventListener('lostpointercapture', () => {
        delete element.dataset.panning;
        element.style.cursor = '';
        element.style.userSelect = '';
    });
});

/**
 * チェックリストの項目の並べ替え（同じタスクの枠をまたいで動かせる）
 *
 * 進捗が変わるので、保存したら詳細を取り直す。
 */
Alpine.directive('checklist-items', (element, { expression }, { cleanup }) => {
    const sortable = Sortable.create(element, {
        animation: 150,
        group: `checklist-${expression}`,
        handle: '[data-item-handle]',
        draggable: '[data-item-id]',
        onEnd: ({ item, from, to, oldIndex, newIndex }) => {
            if (from === to && oldIndex === newIndex) {
                return;
            }

            post(to.dataset.reorderUrl, {
                ids: idsOf(to, 'data-item-id'),
                moved: Number(item.getAttribute('data-item-id')),
            })
                .then(() => window.dispatchEvent(new CustomEvent('task-reload')))
                .catch(() => location.reload());
        },
    });

    cleanup(() => sortable.destroy());
});

Alpine.directive('board', (element, { expression }, { evaluate, cleanup }) => {
    const { tasksUrl, listsUrl, archiveUrl } = evaluate(expression);
    const archiveZone = document.querySelector('[data-archive-zone]');
    // Mac の Ctrl＋クリックは右クリック扱いになるので、Mac では Cmd で複数選択する
    const isMac = /Macintosh/.test(navigator.userAgent);
    // ドラッグしたまま端へ寄せると横へ送る。Chrome 任せだとボードの端に届きにくいので Sortable に任せる
    const autoScroll = { forceAutoScrollFallback: true, scrollSensitivity: 80 };

    const refreshCounts = () => element.querySelectorAll('[data-list-id]').forEach((list) => {
        list.querySelector('[data-list-count]').textContent = list.querySelectorAll('[data-task-id]').length;
    });

    // 他の人の変更でボードが差し替わるときに外す
    const sortables = [];
    cleanup(() => sortables.forEach((sortable) => sortable.destroy()));

    // カードを押したら開く。Ctrl（Mac は Cmd）は複数選択なので開かない
    // 付箋は下からめくれ上がってから開く（resources/css/app.css の .note-peel）。開いたあとは裏で元に戻す
    const peelOpensAt = 260;
    const peelSettlesAt = 700;

    element.addEventListener('click', (event) => {
        const card = event.target.closest('[data-task-id]');

        if (! card || event.ctrlKey || event.metaKey || event.target.closest('button, a, form, [role=menu]')) {
            return;
        }

        const open = () => window.dispatchEvent(new CustomEvent('open-task', { detail: { url: card.dataset.taskUrl } }));

        if (! card.classList.contains('note-card') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            open();

            return;
        }

        // めくれている途中にもう一度押しても、二重には開かない
        if (card.classList.contains('note-peel')) {
            return;
        }

        card.classList.add('note-peel');
        setTimeout(open, peelOpensAt);
        setTimeout(() => card.classList.remove('note-peel'), peelSettlesAt);
    });

    // 置いた付箋は、傾きが戻って小さく弾む（.note-land）
    const land = (items) => items.forEach((item) => {
        item.classList.remove('note-land');
        void item.offsetWidth;
        item.classList.add('note-land');
        setTimeout(() => item.classList.remove('note-land'), 400);
    });

    // リストの並べ替え
    sortables.push(Sortable.create(element, {
        ...autoScroll,
        animation: 150,
        handle: '[data-list-handle]',
        draggable: '[data-list-id]',
        onEnd: () => post(listsUrl, { ids: idsOf(element, 'data-list-id') }).catch(() => location.reload()),
    }));

    // ドラッグ中だけ出るアーカイブの受け皿。ここに落ちたタスクは下の onEnd で処理する
    sortables.push(Sortable.create(archiveZone, {
        group: 'tasks',
        sort: false,
        multiDrag: true,
        selectedClass: 'task-selected',
        draggable: '[data-task-id]',
    }));

    // タスクの並べ替え（リストをまたいで動かせる）。Ctrl（Mac は Cmd）を押しながらクリックすると複数選択できる
    element.querySelectorAll('[data-tasks]').forEach((container) => {
        sortables.push(Sortable.create(container, {
            ...autoScroll,
            animation: 150,
            group: 'tasks',
            draggable: '[data-task-id]',
            multiDrag: true,
            multiDragKey: isMac ? 'Meta' : 'ctrl',
            selectedClass: 'task-selected',
            // ブラウザが撮る写真ではなく、Sortable が作る複製を動かす。付箋をつまんで持ち上げた動きを CSS で付けるため（resources/css/app.css の .sortable-fallback）
            forceFallback: true,
            fallbackTolerance: 3,
            // キーなしのクリックでも1件選択されてしまうので、その場で取り消す
            onSelect: (event) => {
                if (! event.originalEvent?.[isMac ? 'metaKey' : 'ctrlKey']) {
                    Sortable.utils.deselect(event.item);
                }
            },
            onStart: () => archiveZone.classList.remove('hidden'),
            onEnd: (event) => {
                const target = event.to;
                const items = event.items.length > 0 ? event.items : [event.item];

                archiveZone.classList.add('hidden');

                // アーカイブタブの件数と一緒に画面を作り直す
                if (target === archiveZone) {
                    post(archiveUrl, { ids: items.map((item) => Number(item.getAttribute('data-task-id'))) })
                        .finally(() => location.reload());

                    return;
                }

                items.forEach((item) => Sortable.utils.deselect(item));
                refreshCounts();
                land(items);

                post(tasksUrl, {
                    list_id: Number(target.getAttribute('data-tasks')),
                    ids: idsOf(target, 'data-task-id'),
                    moved: items.map((item) => Number(item.getAttribute('data-task-id'))),
                })
                    .then(() => {
                        // 移動元のリストも詰め直す
                        if (event.from !== target) {
                            return post(tasksUrl, {
                                list_id: Number(event.from.getAttribute('data-tasks')),
                                ids: idsOf(event.from, 'data-task-id'),
                            });
                        }
                    })
                    .catch(() => location.reload());
            },
        }));
    });
});

/**
 * 同じプロジェクトを見ている人の変更を、この画面へ反映する
 *
 * 通知には中身がないので、ボードをサーバーから取り直して差し替える。
 * 差し替えると操作中のものが消えるので、ドラッグ・入力・複数選択の最中は待ち、
 * 手が空いたところで反映する。自分の保存が終わる前に取り直すと古い状態へ戻るので、それも待つ。
 */
Alpine.directive('project-live', (element, { expression }, { evaluate, cleanup }) => {
    const { projectId, boardUrl } = evaluate(expression);
    const channel = `projects.${projectId}`;
    const board = element.querySelector('[data-live-board]');
    const archive = element.querySelector('[data-live-archive]');
    const archiveCount = element.querySelector('[data-live-archive-count]');
    const filterLabels = element.querySelector('[data-live-filter-labels]');
    const calendar = element.querySelector('[data-live-calendar]');
    const files = element.querySelector('[data-live-files]');

    let stale = false;
    let fetching = false;

    const isIdle = () => pendingWrites === 0
        && ! Sortable.dragged
        && ! board.querySelector('.task-selected, [data-panning], [data-menu-open]')
        && ! [...board.querySelectorAll('form')].some((form) => form.offsetParent !== null);

    const refresh = async () => {
        if (! stale || fetching || ! isIdle()) {
            return;
        }

        stale = false;
        fetching = true;

        try {
            const response = await fetch(boardUrl, { headers: { Accept: 'application/json' } });

            if (! response.ok) {
                location.reload();

                return;
            }

            const data = await response.json();

            // 取り直している間に操作が始まったら、今回は捨ててやり直す
            if (! isIdle()) {
                stale = true;

                return;
            }

            const scrollLeft = board.querySelector('[x-board]')?.scrollLeft ?? 0;

            // 中の Alpine は差し替えを検知して自動で作り直される
            board.innerHTML = data.board;
            Alpine.store('boardFilter').apply();
            archive.innerHTML = data.archive;
            archiveCount.textContent = data.archiveCount;
            filterLabels.innerHTML = data.filterLabels;
            files.innerHTML = data.files;

            if (calendar) {
                calendar.textContent = JSON.stringify(data.calendar);
                window.dispatchEvent(new CustomEvent('calendar-refresh'));
            }

            const scroller = board.querySelector('[x-board]');

            if (scroller) {
                scroller.scrollLeft = scrollLeft;
            }
        } catch {
            stale = true;
        } finally {
            fetching = false;
        }
    };

    const timer = setInterval(refresh, 500);

    // 自分の変更は通知を待たずに取り直す（Reverb が止まっていても画面が古いままにならない）
    const onRefresh = () => {
        stale = true;
        refresh();
    };

    window.addEventListener('board-refresh', onRefresh);

    window.Echo.private(channel).listen('.board.changed', ({ reload }) => {
        if (reload) {
            location.reload();

            return;
        }

        stale = true;
        refresh();
    });

    // 接続が切れていた間の通知は届かないので、つなぎ直したら取り直す
    const { connection } = window.Echo.connector.pusher;
    let connectedBefore = connection.state === 'connected';

    const onConnected = () => {
        stale = stale || connectedBefore;
        connectedBefore = true;
    };

    connection.bind('connected', onConnected);

    cleanup(() => {
        clearInterval(timer);
        window.removeEventListener('board-refresh', onRefresh);
        connection.unbind('connected', onConnected);
        window.Echo.leave(channel);
    });
});

/**
 * ダッシュボードのグループの割り当て
 *
 * assigned はプロジェクト ID → グループ ID（グループなしは null）。カードの ⋯ のチェックをこれで出すので、
 * ドラッグで動かしたあとも読み込み直さずに合う。dragging はドラッグ中だけ「グループなし」の受け皿を出すのに使う。
 */
Alpine.store('projectGroups', {
    assigned: {},
    dragging: false,

    of(projectId) {
        return this.assigned[projectId] ?? null;
    },
});

/**
 * ダッシュボードのプロジェクトをドラッグしてグループへ入れる（グループの入れ物ごとに付ける）
 *
 * グループの中はプロジェクト名順なので、置いた場所ではなく名前順の位置へ収める。
 * 同じグループの中で動かしただけのときは元の位置へ戻るだけで、何も送らない。
 */
Alpine.directive('project-group-drop', (element, _, { cleanup }) => {
    const store = Alpine.store('projectGroups');
    const groupIdOf = (container) => (container.dataset.groupId === '' ? null : Number(container.dataset.groupId));
    let justDropped = false;

    const placeByName = (item, container) => {
        const name = item.dataset.projectName;
        const next = [...container.querySelectorAll(':scope > [data-project-id]')]
            .find((sibling) => sibling !== item && sibling.dataset.projectName.localeCompare(name, 'ja') > 0);

        container.insertBefore(item, next ?? null);
    };

    // カードの中のリンクをブラウザが掴んでしまうと Sortable のドラッグにならない
    const preventNativeDrag = (event) => event.preventDefault();
    // 置いたときの mouseup がカードのリンクのクリックになって、ボードへ飛ばないようにする
    const swallowClick = (event) => {
        if (justDropped) {
            event.preventDefault();
            event.stopPropagation();
        }
    };

    element.addEventListener('dragstart', preventNativeDrag);
    element.addEventListener('click', swallowClick, true);

    const sortable = Sortable.create(element, {
        group: 'dashboard-projects',
        draggable: '[data-project-id]',
        animation: 150,
        forceFallback: true,
        fallbackTolerance: 3,
        // スマホでは長押しで掴む（そのままなぞるとスクロール）
        delay: 200,
        delayOnTouchOnly: true,
        ghostClass: 'project-drag-ghost',
        onStart: () => {
            store.dragging = true;
        },
        onEnd: ({ item, from, to }) => {
            store.dragging = false;
            justDropped = true;
            setTimeout(() => {
                justDropped = false;
            });

            placeByName(item, to);

            if (from === to) {
                return;
            }

            const projectId = Number(item.dataset.projectId);
            const groupId = groupIdOf(to);

            store.assigned = { ...store.assigned, [projectId]: groupId };
            window.dispatchEvent(new CustomEvent('dashboard-project-moved', {
                detail: { id: projectId, name: item.dataset.projectName, from: groupIdOf(from), to: groupId },
            }));

            post(item.dataset.groupUrl, { _method: 'PUT', group_id: groupId }).catch(() => location.reload());
        },
    });

    cleanup(() => {
        sortable.destroy();
        element.removeEventListener('dragstart', preventNativeDrag);
        element.removeEventListener('click', swallowClick, true);
    });
});

/**
 * プロジェクトのお気に入り
 *
 * いいねと同じで、押した瞬間に画面へ反映して通信は裏で走らせる。
 * 失敗したら元の状態に戻す。
 */
Alpine.store('favorites', {
    ids: [],

    has(id) {
        return this.ids.includes(id);
    },

    set(id, isFavorite) {
        this.ids = isFavorite
            ? [...new Set([...this.ids, id])]
            : this.ids.filter((current) => current !== id);
    },

    async toggle(id, url) {
        const before = this.has(id);

        this.set(id, ! before);

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content ?? '',
                    Accept: 'application/json',
                },
            });

            if (! response.ok) {
                throw new Error(response.statusText);
            }

            const { is_favorite: isFavorite } = await response.json();

            this.set(id, isFavorite);
        } catch {
            this.set(id, before);
        }
    },
});

/**
 * 左のプロジェクトリスト
 *
 * 広い画面では畳める列（状態は覚えておく）、狭い画面では開閉する引き出しになる。
 * 保存領域が使えないブラウザでも、覚えられないだけで動くようにする。
 */
const CLOSED_GROUPS_KEY = 'flow.sidebar.closedGroups';

const closedGroups = () => {
    try {
        return JSON.parse(localStorage.getItem(CLOSED_GROUPS_KEY) ?? '[]');
    } catch {
        return [];
    }
};

const remember = (storage, key, value) => {
    try {
        storage.setItem(key, value);
    } catch {
        // 覚えられないだけ
    }
};

Alpine.store('sidebar', {
    drawer: false,
    movingTimer: null,

    toggle() {
        if (! window.matchMedia('(min-width: 64rem)').matches) {
            this.drawer = ! this.drawer;

            return;
        }

        const root = document.documentElement;
        const collapsed = root.dataset.sidebar !== 'closed';

        if (collapsed) {
            root.dataset.sidebar = 'closed';
        } else {
            delete root.dataset.sidebar;
        }

        remember(localStorage, 'flow.sidebar.collapsed', collapsed ? '1' : '0');

        // 右端の波は動いている間だけ出す
        root.dataset.sidebarMoving = '';
        clearTimeout(this.movingTimer);
        this.movingTimer = setTimeout(() => delete root.dataset.sidebarMoving, 540);
    },
});

Alpine.data('sidebarGroup', (name, hasCurrent) => ({
    open: hasCurrent || ! closedGroups().includes(name),

    toggle() {
        this.open = ! this.open;

        const others = closedGroups().filter((closed) => closed !== name);

        remember(localStorage, CLOSED_GROUPS_KEY, JSON.stringify(this.open ? others : [...others, name]));
    },
}));

window.addEventListener('pagehide', () => {
    const tree = document.querySelector('[data-sidebar-scroll]');

    if (tree) {
        remember(sessionStorage, 'flow.sidebar.scroll', String(tree.scrollTop));
    }
});

/**
 * リストとタスクの ⋯ メニュー
 *
 * 押した場所の下に出す。画面の端で切れるときは内側へずらす。
 */
Alpine.data('boardMenu', () => ({
    menuOpen: false,

    toggle() {
        this.menuOpen = ! this.menuOpen;

        if (! this.menuOpen) {
            return;
        }

        this.$nextTick(() => {
            if (! this.menuOpen) {
                return;
            }

            const { panel } = this.$refs;
            const trigger = this.$refs.trigger.getBoundingClientRect();

            // x-show が表示するより先にここへ来ることがある。隠れたままだと幅が 0 になり、右へずれて出る
            panel.style.removeProperty('display');
            panel.style.left = `${Math.max(8, trigger.right - panel.offsetWidth)}px`;
            panel.style.top = `${Math.max(8, Math.min(trigger.bottom + 4, window.innerHeight - panel.offsetHeight - 8))}px`;
        });
    },
}));

/**
 * アーカイブの確認
 *
 * 取り消し用のトーストが出るので、ドラッグでのアーカイブには出さない。
 */
Alpine.data('archiveConfirm', () => ({
    kind: '',
    name: '',
    note: '',
    form: null,

    ask(event) {
        const form = event.target;

        if (! form.dataset.archiveConfirm) {
            return;
        }

        event.preventDefault();

        this.form = form;
        this.kind = form.dataset.archiveConfirm;
        this.name = form.dataset.name;
        this.note = form.dataset.note ?? '';
        this.$refs.dialog.showModal();
    },

    accept() {
        // 確認している間に他の人の変更でボードが差し替わっていても送れるようにする
        if (! this.form.isConnected) {
            document.body.append(this.form);
        }

        // submit() は submit イベントを起こさないので、ここへ戻ってこない
        this.form.submit();
    },
}));

/**
 * 完了のタスクをまとめてアーカイブするボタン（resources/views/projects/partials/board-filter.blade.php）
 *
 * ボードに出ている完了のタスクを数える。絞り込みで隠れているもの（.hidden）と、ドラッグ中の複製は数えない。
 * ステータスの変更・絞り込み・他の人の変更でのボードの差し替えに付いていけるよう、ボードの変化を見張って数え直す。
 */
Alpine.data('archiveDone', () => ({
    ids: [],

    init() {
        const board = document.querySelector('[data-live-board]');

        if (! board) {
            return;
        }

        let queued = false;
        const recount = () => {
            queued = false;
            this.ids = [...board.querySelectorAll('article[data-task-id][data-status="done"]:not(.hidden, .sortable-fallback)')]
                .map((card) => Number(card.dataset.taskId));
        };

        const observer = new MutationObserver(() => {
            if (! queued) {
                queued = true;
                requestAnimationFrame(recount);
            }
        });

        observer.observe(board, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-status'] });
        recount();
    },
}));

/**
 * カードの詳細の開閉（拡張する / 折り畳む）。全プロジェクト共通で覚えておく
 */
Alpine.store('cardView', {
    expanded: document.documentElement.dataset.cards === 'expanded',

    toggle() {
        const html = document.documentElement;

        // Chrome では、ページを開いてから最初の data-cards の書き換えでは拡張・折り畳みの動きが始まらない。
        // 見た目の変わらない値（今の状態のまま末尾に - を付けたもの）を一度挟んでから切り替える。
        // CSS は [data-cards^='expanded'] で見ているので、'expanded-' は拡張したまま、'collapsed-' は畳んだまま
        html.dataset.cards = this.expanded ? 'expanded-' : 'collapsed-';
        void html.offsetHeight;

        this.expanded = ! this.expanded;
        html.dataset.cards = this.expanded ? 'expanded' : 'collapsed';

        remember(localStorage, 'flow.cards.expanded', this.expanded ? '1' : '0');
    },
});

/**
 * ボードの絞り込み
 *
 * カードに持たせた data-status / data-due / data-assignees / data-labels / data-followed（と未読の store）を見て、画面の中で隠すだけ。
 * 種類どうしは AND、同じ種類の中は OR。フォームの送信で読み込み直しても消えないよう、タブの間は覚えておく。
 */
const ymd = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
].join('-');

const daysFrom = (date, days) => {
    const result = new Date(date);

    result.setDate(result.getDate() + days);

    return result;
};

/**
 * 今日の日付（YYYY-MM-DD）。画面を開いたまま日付が変わったら更新する（期限の印が切り替わる）
 */
Alpine.store('today', {
    value: ymd(new Date()),

    init() {
        const refresh = () => {
            this.value = ymd(new Date());
        };

        setInterval(refresh, 60 * 1000);
        document.addEventListener('visibilitychange', refresh);
    },
});

/**
 * 期限が近いタスクの印（x-due-chip）
 *
 * 今日を1日目と数え、3日目（明後日）までを「近い」とする。
 * 期限切れ＝overdue / 今日＝today / 明日・明後日＝soon（「あと1日」「あと2日」）。それより先は出さない。
 */
const DUE_SOON_DAYS = 3;

Alpine.data('dueChip', (due, classes) => ({
    classes,

    // 終了日 - 今日 の日数（時刻やタイムゾーンに左右されないよう日付だけで比べる）
    get diff() {
        const toDay = (value) => {
            const [y, m, d] = value.split('-').map(Number);

            return Date.UTC(y, m - 1, d) / 86400000;
        };

        return toDay(due) - toDay(this.$store.today.value);
    },

    get tone() {
        if (this.diff < 0) {
            return 'overdue';
        }

        if (this.diff === 0) {
            return 'today';
        }

        return this.diff < DUE_SOON_DAYS ? 'soon' : null;
    },

    get text() {
        const [y, m, d] = due.split('-').map(Number);
        const weekday = '日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
        const date = `${m}/${d}(${weekday})`;

        return {
            overdue: `期限切れ ${date}`,
            today: '今日まで',
            // 「あと○日」は一般的な数え方（終了日 - 今日）。明日なら「あと1日」
            soon: `あと${this.diff}日 ${date}`,
        }[this.tone] ?? '';
    },
}));

/**
 * 選んだ締切日の範囲の一覧（ボードとタスク一覧の絞り込みで共通）
 *
 * [から, まで] で、空なら上限・下限なし。日付が未入力のカスタムは含めない。
 */
const dueRangesFor = (dues, customFrom, customTo) => {
    const today = new Date();
    const monday = daysFrom(today, -((today.getDay() + 6) % 7));

    const ranges = {
        past: ['', ymd(daysFrom(today, -1))],
        today: [ymd(today), ymd(today)],
        tomorrow: [ymd(daysFrom(today, 1)), ymd(daysFrom(today, 1))],
        week: [ymd(monday), ymd(daysFrom(monday, 6))],
        nextWeek: [ymd(daysFrom(monday, 7)), ymd(daysFrom(monday, 13))],
        next14: [ymd(today), ymd(daysFrom(today, 14))],
        custom: [customFrom, customTo],
    };

    return dues.map((due) => ranges[due]).filter(([from, to]) => from || to);
};

/** 終了日が範囲のどれかに入っているか。範囲を選んでいなければ全部通す */
const dueMatches = (due, ranges) => ranges.length === 0
    || (Boolean(due) && ranges.some(([from, to]) => (! from || due >= from) && (! to || due <= to)));

/**
 * タスク一覧の絞り込み（resources/views/tasks/index.blade.php）
 *
 * 文字・ステータス・締切日で、画面の中の行を隠すだけ。条件はブラウザのタブを閉じるまで覚えておく。
 * rows は行ごとの { text, status, due }（件数を数えるのに使う）。statusOptions はいま選べるステータス
 * （「すべて」で選んだ完了・中止は「未完了」では外せなくなるので、覚えていても外す）。
 */
Alpine.data('myTaskFilter', (rows, statusOptions) => ({
    key: 'flow.filter.my-tasks',
    rows,
    query: '',
    statuses: [],
    dues: [],
    from: '',
    to: '',
    menuOpen: false,

    init() {
        try {
            const { statuses = [], dues = [], from = '', to = '' } = JSON.parse(sessionStorage.getItem(this.key) ?? '{}');

            Object.assign(this, { statuses: statuses.filter((status) => statusOptions.includes(status)), dues, from, to });
        } catch {
            // 覚えていなければ絞り込みなし
        }
    },

    get count() {
        return this.statuses.length + this.dues.length;
    },

    get hitCount() {
        const ranges = this.ranges();

        return this.rows.filter((row) => this.matches(row, ranges)).length;
    },

    ranges() {
        return dueRangesFor(this.dues, this.from, this.to);
    },

    matches({ text, status, due }, ranges = this.ranges()) {
        return text.includes(this.query.trim().toLowerCase())
            && (this.statuses.length === 0 || this.statuses.includes(status))
            && dueMatches(due, ranges);
    },

    changed() {
        const { statuses, dues, from, to } = this;

        remember(sessionStorage, this.key, JSON.stringify({ statuses, dues, from, to }));
    },

    toggle(field, value) {
        this[field] = this[field].includes(value)
            ? this[field].filter((current) => current !== value)
            : [...this[field], value];
        this.changed();
    },

    clear() {
        Object.assign(this, { statuses: [], dues: [], from: '', to: '' });
        this.changed();
    },
}));

Alpine.store('boardFilter', {
    key: null,
    me: null,
    statuses: [],
    dues: [],
    from: '',
    to: '',
    assignees: [],
    labels: [],
    mine: false,
    followed: false,
    unread: false,

    get count() {
        return this.statuses.length + this.assignees.length + this.dues.length + this.labels.length;
    },

    /** マイタスク・フォロー中・未読ありも含めた、使っている条件の数（「絞り込み中」のボタンに出す） */
    get activeCount() {
        return this.count + [this.mine, this.followed, this.unread].filter(Boolean).length;
    },

    load(projectId, me) {
        this.key = `flow.filter.${projectId}`;
        this.me = me;

        try {
            Object.assign(this, JSON.parse(sessionStorage.getItem(this.key) ?? '{}'));
        } catch {
            // 覚えていなければ絞り込みなし
        }

        this.apply();
    },

    changed() {
        const { statuses, dues, from, to, assignees, labels, mine, followed, unread } = this;

        remember(sessionStorage, this.key, JSON.stringify({ statuses, dues, from, to, assignees, labels, mine, followed, unread }));
        this.apply();
    },

    toggle(field, value) {
        this[field] = this[field].includes(value)
            ? this[field].filter((current) => current !== value)
            : [...this[field], value];
        this.changed();
    },

    toggleMine() {
        this.mine = ! this.mine;
        this.changed();
    },

    toggleFollowed() {
        this.followed = ! this.followed;
        this.changed();
    },

    toggleUnread() {
        this.unread = ! this.unread;
        this.changed();
    },

    clear() {
        Object.assign(this, { statuses: [], dues: [], from: '', to: '', assignees: [], labels: [], mine: false, followed: false, unread: false });
        this.changed();
    },


    dueRanges() {
        return dueRangesFor(this.dues, this.from, this.to);
    },

    matches(card, ranges) {
        const { taskId, status, due, assignees, labels, followed } = card.dataset;
        const ids = assignees ? assignees.split(',').map(Number) : [];
        const labelIds = labels ? labels.split(',').map(Number) : [];

        if (this.statuses.length > 0 && ! this.statuses.includes(status)) {
            return false;
        }

        if (this.mine && ! ids.includes(this.me)) {
            return false;
        }

        if (this.followed && followed !== '1') {
            return false;
        }

        if (this.unread && ! Alpine.store('unread').hasTask(taskId)) {
            return false;
        }

        if (this.assignees.length > 0 && ! this.assignees.some((id) => (id === 0 ? ids.length === 0 : ids.includes(id)))) {
            return false;
        }

        if (this.labels.length > 0 && ! this.labels.some((id) => (id === 0 ? labelIds.length === 0 : labelIds.includes(id)))) {
            return false;
        }

        return dueMatches(due, ranges);
    },

    apply() {
        const ranges = this.dueRanges();

        document.querySelectorAll('article[data-status]').forEach((card) => {
            card.classList.toggle('hidden', ! this.matches(card, ranges));
        });
    },
});

/**
 * タスクのタグの選択
 *
 * 種類を追加・編集すると詳細画面ごと差し替わるので、選びかけの内容は外側の labelDraft に持ち、
 * 差し替わったあとも開いたまま続けられるようにする。
 */
Alpine.data('labelPicker', (saved, max, urls, defaultColor) => ({
    view: 'pick',
    selected: [],
    form: { action: '', method: 'POST', name: '', color: defaultColor, editing: false, destroy: '' },

    get full() {
        return this.selected.length >= max;
    },

    init() {
        this.selected = this.labelDraft ?? [...saved];

        if (this.labelDraft) {
            this.$nextTick(() => this.$refs.labels.showModal());
        }
    },

    open() {
        this.selected = [...saved];
        this.labelDraft = [...saved];
        this.view = 'pick';
        this.$refs.labels.showModal();
    },

    close() {
        this.labelDraft = null;
        this.$refs.labels.close();
    },

    toggle(id) {
        if (this.selected.includes(id)) {
            this.selected = this.selected.filter((current) => current !== id);
        } else if (! this.full) {
            this.selected = [...this.selected, id];
        }

        this.labelDraft = [...this.selected];
    },

    clear() {
        this.selected = [];
        this.labelDraft = [];
    },

    add() {
        this.form = { action: urls.store, method: 'POST', name: '', color: defaultColor, editing: false, destroy: '' };
        this.view = 'form';
        this.$nextTick(() => this.$refs.labelName.focus());
    },

    edit({ name, color, url }) {
        this.form = { action: url, method: 'PUT', name, color, editing: true, destroy: url };
        this.view = 'form';
        this.$nextTick(() => this.$refs.labelName.focus());
    },
}));

/**
 * タスクのタイトルと説明の編集
 *
 * 保存ボタンはなく、フォーカスを外すと保存する。変えていなければ送らない。Esc で取り消す。
 */
Alpine.data('blurEdit', (saved) => ({
    editing: false,

    finish(input) {
        const value = input.value.trim();

        this.editing = false;

        // 必須の項目を空にしたときは元に戻す
        if (value === saved.trim() || (input.required && value === '')) {
            input.value = saved;

            return;
        }

        input.form.requestSubmit();
    },

    cancel(input) {
        input.value = saved;
        input.blur();
    },
}));

/**
 * チェックリストの項目名の入力（追加と編集。x-ref="itemName" の textarea を持つ）
 *
 * Enter のほか、入力欄の外へフォーカスが出ても保存する。空のまま、または変えていなければ送らない。Esc で取り消す。
 */
Alpine.data('checklistItemInput', () => ({
    editing: false,
    // 送ったあとの差し替えでも入力欄からフォーカスが外れるので、同じ内容を二重に送らないよう覚えておく
    sent: false,

    start() {
        this.sent = false;
        this.editing = true;
        this.$nextTick(() => this.$refs.itemName.select());
    },

    focusout(event) {
        const input = this.$refs.itemName;

        // 保存・やめるのボタンへ移っただけのときと、別のウィンドウへ切り替えただけのときは続ける
        if (this.sent || input.form.contains(event.relatedTarget) || document.activeElement === event.target) {
            return;
        }

        const original = input.defaultValue.trim();
        const value = input.value.trim();

        // 追加の欄は元が空なので、空のときもここで終わる
        if (value === original || value === '') {
            this.cancel();

            return;
        }

        this.editing = false;
        input.form.requestSubmit();
    },

    cancel() {
        const input = this.$refs.itemName;

        input.value = input.defaultValue;
        this.editing = false;
        input.dispatchEvent(new Event('input'));
    },

    // 変換の取り消しの Esc では何もしない。追加の欄が空なら、ふつうの Esc としてダイアログを閉じる
    escape(event) {
        if (event.isComposing || event.keyCode === 229 || (! this.editing && this.$refs.itemName.value === '')) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.cancel();
    },
}));

/**
 * プロジェクトのカレンダー（resources/views/projects/partials/calendar.blade.php）
 *
 * 2つの表示を切り替えられる（選んだ表示はブラウザに覚えておく）。
 * - カレンダー: 月で区切らず、週が縦に続く。週の中では帯が重ならないよう段を分け、段の数だけ週の高さを伸ばす
 * - タイムライン: 日付を横に並べ、1タスク＝1行でリストごとにまとめる
 * どちらもスクロールで前後の月へ進み、端に近づくと数か月ずつ描き足す。
 * 帯の端のドラッグで開始日・終了日を、帯そのもののドラッグで期間を保ったまま日をずらせる。
 * ボードの絞り込み（$store.boardFilter）で外れるタスクは出さない。見ている月はタブの間だけ覚えておく。
 */
Alpine.data('taskCalendar', (projectId) => {
    const key = `flow.calendar.${projectId}`;
    const viewKey = 'flow.calendar.view';
    const today = ymd(new Date());
    const DAY_HEIGHT = 30;
    const BAR_HEIGHT = 22;
    // タイムラインの1日の幅と、左のタスク名の列の幅
    const DAY_WIDTH = 36;
    const NAME_WIDTH = 240;
    // 描いておく範囲（見ている月の何か月前から何か月後まで）と、端に近づいたときに足す月数
    const BEFORE = 3;
    const AFTER = 6;
    const EXTEND = 3;
    // スクロールしても上に残る見出し（曜日・日付）の高さ
    const HEADER_HEIGHT = 33;
    // ドラッグ中に端へ寄せるとスクロールする帯の幅。深く入るほど速い
    const EDGE = 48;

    const dayNumber = (value) => {
        const [y, m, d] = value.split('-').map(Number);

        return Date.UTC(y, m - 1, d) / 86400000;
    };
    const shiftDate = (value, days) => {
        const [y, m, d] = value.split('-').map(Number);

        return ymd(new Date(y, m - 1, d + days));
    };

    let saved = null;
    let savedView = null;

    try {
        saved = sessionStorage.getItem(key);
        savedView = localStorage.getItem(viewKey);
    } catch {
        // 覚えていなければ今月のカレンダー
    }

    const shown = saved ? new Date(`${saved}-01T00:00:00`) : new Date();
    const monthStart = (year, month) => new Date(year, month, 1);

    return {
        tasks: [],
        view: savedView === 'timeline' ? 'timeline' : 'month',
        // いちばん上（タイムラインではいちばん左）に見えている月。見出しに出す
        shownYear: shown.getFullYear(),
        shownMonth: shown.getMonth(),
        // 描いている範囲（月の初日）
        from: monthStart(shown.getFullYear(), shown.getMonth() - BEFORE),
        to: monthStart(shown.getFullYear(), shown.getMonth() + AFTER),
        // ドラッグしている間の期間（{ id, edge, start, end, moved }。edge は start / end / move）
        resizing: null,
        // ドラッグを終えた直後のクリックで詳細が開かないようにする
        suppressClick: false,
        // 前に描き足している最中（スクロール位置を戻し終えるまで次を足さない）
        extendingBefore: false,
        dayWidth: DAY_WIDTH,
        nameWidth: NAME_WIDTH,

        init() {
            this.load();

            // タブや表示を切り替えたとき（それまでは隠れていて大きさがない）に、見ている月の頭へスクロールする
            const restore = () => this.$nextTick(() => this.scrollToMonth(this.shownYear, this.shownMonth, 'instant'));

            this.$watch('tab', (tab) => tab === 'calendar' && restore());
            this.$watch('view', (view) => {
                remember(localStorage, viewKey, view);
                restore();
            });
            restore();
        },

        load() {
            try {
                this.tasks = JSON.parse(this.$refs.data.textContent);
            } catch {
                this.tasks = [];
            }
        },

        get scroller() {
            return this.view === 'timeline' ? this.$refs.timeline : this.$refs.scroller;
        },

        get label() {
            return `${this.shownYear}年${this.shownMonth + 1}月`;
        },

        shift(months) {
            this.scrollToMonth(this.shownYear, this.shownMonth + months);
        },

        goToday() {
            const now = new Date();

            this.scrollToMonth(now.getFullYear(), now.getMonth(), 'smooth', ymd(now));
        },

        /**
         * その月の1日（target を渡せばその日）を見出しのすぐ下（タイムラインでは名前の列のすぐ右）まで送る
         * 描いていなければ描き足す
         */
        async scrollToMonth(year, month, behavior = 'smooth', target = null) {
            const first = monthStart(year, month);

            if (first < this.from) {
                this.from = monthStart(year, month - EXTEND);
            }

            if (first >= this.to) {
                this.to = monthStart(year, month + EXTEND);
            }

            await this.$nextTick();

            const date = target ?? ymd(first);

            if (this.view === 'timeline') {
                // 今日へ送るときは、少し前の日から見えるようにする
                const offset = dayNumber(date) - dayNumber(ymd(this.from)) - (target ? 3 : 0);

                this.$refs.timeline.scrollTo({ left: offset * DAY_WIDTH, behavior });
            } else {
                const week = [...this.$refs.scroller.querySelectorAll('[data-week]')]
                    .find((element) => element.dataset.week <= date && date <= element.dataset.weekEnd);

                if (week) {
                    this.$refs.scroller.scrollTo({ top: week.offsetTop - HEADER_HEIGHT, behavior });
                }
            }

            this.setShown(first);
        },

        setShown(date) {
            this.shownYear = date.getFullYear();
            this.shownMonth = date.getMonth();
            remember(sessionStorage, key, `${this.shownYear}-${String(this.shownMonth + 1).padStart(2, '0')}`);
        },

        /**
         * スクロールしたら、見えている先頭の月を見出しにする。端に近づいたら描き足す
         */
        async scrolled() {
            const scroller = this.scroller;
            const timeline = this.view === 'timeline';
            let middle = null;

            if (timeline) {
                // 左端から1週間ほど入ったところの日の月にする
                middle = shiftDate(ymd(this.from), Math.floor(scroller.scrollLeft / DAY_WIDTH) + 3);
            } else {
                const top = scroller.scrollTop + HEADER_HEIGHT + 1;
                const week = [...scroller.querySelectorAll('[data-week]')]
                    .find((element) => element.offsetTop + element.offsetHeight > top);

                // 週の真ん中（水曜）の月にする。7日のうち4日以上がその月になる
                middle = week?.dataset.weekMiddle;
            }

            if (middle) {
                const [y, m] = middle.split('-').map(Number);

                if (y !== this.shownYear || m - 1 !== this.shownMonth) {
                    this.setShown(new Date(y, m - 1, 1));
                }
            }

            const position = timeline ? scroller.scrollLeft : scroller.scrollTop;
            const viewport = timeline ? scroller.clientWidth : scroller.clientHeight;
            const total = timeline ? scroller.scrollWidth : scroller.scrollHeight;

            if (position + viewport > total - 400) {
                this.to = monthStart(this.to.getFullYear(), this.to.getMonth() + EXTEND);
            }

            // 前に描き足すと中身がずれるので、増えた分だけスクロール位置を戻す
            if (position < 400 && ! this.extendingBefore) {
                this.extendingBefore = true;
                const before = total;

                this.from = monthStart(this.from.getFullYear(), this.from.getMonth() - EXTEND);
                await this.$nextTick();

                if (timeline) {
                    scroller.scrollLeft += scroller.scrollWidth - before;
                } else {
                    scroller.scrollTop += scroller.scrollHeight - before;
                }

                this.extendingBefore = false;
            }
        },

        /** 絞り込みに合うタスク。ボードのカードと同じ判定にかける。ドラッグ中のものは動かした先の期間にする */
        get visibleTasks() {
            const filter = Alpine.store('boardFilter');
            const ranges = filter.dueRanges();
            const resizing = this.resizing;

            return this.tasks.map((task) => (resizing?.id === task.id ? { ...task, start: resizing.start, end: resizing.end } : task)).filter((task) => filter.matches({
                dataset: {
                    taskId: String(task.id),
                    status: task.status,
                    due: task.due ?? '',
                    assignees: task.assignees.join(','),
                    labels: task.labels.join(','),
                    followed: task.followed ? '1' : '',
                },
            }, ranges));
        },

        /** 描いている範囲の最後の日 */
        get last() {
            return new Date(this.to.getFullYear(), this.to.getMonth() + 1, 0);
        },

        dayOf(date) {
            return {
                date: ymd(date),
                number: date.getDate(),
                month: date.getMonth() + 1,
                weekday: date.getDay(),
                // 月の境目が分かるよう、1か月おきに地の色を変える
                shaded: date.getMonth() % 2 === 1,
            };
        },

        get weeks() {
            const tasks = [...this.visibleTasks].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.number - b.number);
            const weeks = [];

            for (let start = daysFrom(this.from, -this.from.getDay()); start <= this.last; start = daysFrom(start, 7)) {
                const days = Array.from({ length: 7 }, (_, index) => this.dayOf(daysFrom(start, index)));
                const from = days[0].date;
                const to = days[6].date;
                const lanes = [];
                const bars = [];

                for (const task of tasks) {
                    if (task.end < from || task.start > to) {
                        continue;
                    }

                    const column = task.start < from ? 0 : days.findIndex((day) => day.date === task.start);
                    const end = task.end > to ? 6 : days.findIndex((day) => day.date === task.end);
                    // 空いている一番上の段に入れる（段ごとに、最後に埋まっている列を覚えておく）
                    let lane = lanes.findIndex((used) => used < column);

                    if (lane === -1) {
                        lane = lanes.length;
                    }

                    lanes[lane] = end;
                    bars.push({
                        id: `${task.id}-${from}`,
                        task,
                        column,
                        span: end - column + 1,
                        lane,
                        continuesBefore: task.start < from,
                        continuesAfter: task.end > to,
                    });
                }

                weeks.push({
                    start: from,
                    end: to,
                    middle: days[3].date,
                    days,
                    bars,
                    height: Math.max(96, DAY_HEIGHT + lanes.length * (BAR_HEIGHT + 2) + 8),
                });
            }

            return weeks;
        },

        barStyle(bar) {
            return {
                top: `${DAY_HEIGHT + bar.lane * (BAR_HEIGHT + 2)}px`,
                left: `calc(${(bar.column / 7) * 100}% + 3px)`,
                width: `calc(${(bar.span / 7) * 100}% - 6px)`,
                backgroundColor: `${bar.task.color}26`,
                borderLeftColor: bar.task.color,
            };
        },

        /** タイムラインの日付の列 */
        get days() {
            const days = [];

            for (let date = new Date(this.from); date <= this.last; date = daysFrom(date, 1)) {
                days.push(this.dayOf(date));
            }

            return days;
        },

        /** タイムラインの月の行（月ごとの日数） */
        get months() {
            const months = [];

            for (const day of this.days) {
                const key = day.date.slice(0, 7);
                const last = months.at(-1);

                if (last?.key === key) {
                    last.days += 1;
                } else {
                    months.push({ key, label: `${key.slice(0, 4)}年${day.month}月`, days: 1 });
                }
            }

            return months;
        },

        /** タイムラインの行。リストの見出しと、その中のタスク（ボードと同じ並び） */
        get rows() {
            const rows = [];
            let listId = null;

            for (const task of this.visibleTasks) {
                if (task.listId !== listId) {
                    listId = task.listId;
                    rows.push({ key: `list-${listId}`, list: { name: task.list, color: task.color } });
                }

                rows.push({ key: `task-${task.id}`, task });
            }

            return rows;
        },

        timelineBarStyle(task) {
            const offset = dayNumber(task.start) - dayNumber(ymd(this.from));
            const span = dayNumber(task.end) - dayNumber(task.start) + 1;

            return {
                left: `${NAME_WIDTH + offset * DAY_WIDTH + 2}px`,
                width: `${span * DAY_WIDTH - 4}px`,
                backgroundColor: `${task.color}26`,
                borderLeftColor: task.color,
            };
        },

        get todayLeft() {
            return NAME_WIDTH + (dayNumber(today) - dayNumber(ymd(this.from))) * DAY_WIDTH;
        },

        /** カレンダーの日付は「11/12」のように月も出す（月の境目は、1か月おきに地の色を変えて分かるようにしている） */
        dayLabel(day) {
            return `${day.month}/${day.number}`;
        },

        weekdayLabel(day) {
            return '日月火水木金土'[day.weekday];
        },

        dayClass(day) {
            if (day.date === today) {
                return 'bg-sky-500 text-white';
            }

            const color = { 0: 'text-rose-500', 6: 'text-sky-600' }[day.weekday] ?? 'text-slate-600';

            return color;
        },

        /**
         * 帯をドラッグする。edge が start / end なら端を動かして開始日／終了日を変え、move なら期間を保ったまま日をずらす
         * 離したら保存する。開始日は終了日を越えられない（逆も同じ）
         * スクロールする枠の端に寄せると、寄せている間スクロールし続ける（月をまたいで動かせる）
         * 動かさずに離したときは、ふつうのクリックとして詳細が開く
         */
        startDrag(event, task, edge) {
            if (! task.periodUrl || event.button !== 0) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            const scroller = this.scroller;
            const timeline = this.view === 'timeline';
            const dateAt = (x, y) => document.elementsFromPoint(x, y)
                .find((element) => element.dataset?.calendarDate)?.dataset.calendarDate;
            // 丸ごと動かすときは、掴んだ日からの差だけずらす
            const grabbed = dateAt(event.clientX, event.clientY);

            // 週をまたぐと掴んだ要素が作り直されるので、動きは画面全体で受け取る
            this.resizing = { id: task.id, edge, start: task.start, end: task.end, moved: false };
            document.documentElement.classList.add(edge === 'move' ? 'calendar-moving' : 'calendar-resizing');

            let pointer = { x: event.clientX, y: event.clientY };
            let scrollTimer = null;
            let speed = 0;

            const pick = () => {
                const date = dateAt(pointer.x, pointer.y);

                if (! date) {
                    return;
                }

                let next;

                if (edge === 'move') {
                    if (! grabbed) {
                        return;
                    }

                    const delta = dayNumber(date) - dayNumber(grabbed);

                    next = { start: shiftDate(task.start, delta), end: shiftDate(task.end, delta) };
                } else if (edge === 'start') {
                    next = { start: date < this.resizing.end ? date : this.resizing.end };
                } else {
                    next = { end: date > this.resizing.start ? date : this.resizing.start };
                }

                const changed = next.start !== undefined && next.start !== this.resizing.start
                    || next.end !== undefined && next.end !== this.resizing.end;

                Object.assign(this.resizing, next);
                this.resizing.moved ||= changed;
            };

            const autoScroll = () => {
                const rect = scroller.getBoundingClientRect();
                const before = timeline
                    ? rect.left + NAME_WIDTH + EDGE - pointer.x
                    : rect.top + HEADER_HEIGHT + EDGE - pointer.y;
                const after = timeline ? pointer.x - (rect.right - EDGE) : pointer.y - (rect.bottom - EDGE);
                const depth = Math.min(1, Math.max(before, after, 0) / EDGE);

                speed = depth === 0 ? 0 : (after > 0 ? 1 : -1) * Math.round(2 + depth * 8);

                if (speed === 0) {
                    clearInterval(scrollTimer);
                    scrollTimer = null;

                    return;
                }

                scrollTimer ??= setInterval(() => {
                    if (timeline) {
                        scroller.scrollLeft += speed;
                    } else {
                        scroller.scrollTop += speed;
                    }

                    pick();
                }, 16);
            };

            const onMove = (moveEvent) => {
                pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
                autoScroll();
                pick();
            };

            const onUp = () => {
                clearInterval(scrollTimer);
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                document.documentElement.classList.remove('calendar-moving', 'calendar-resizing');

                const { start, end, moved } = this.resizing;
                this.resizing = null;

                // 動かさずに離したときは、帯のふつうのクリックで詳細が開く
                if (! moved) {
                    return;
                }

                this.suppressClick = true;
                setTimeout(() => {
                    this.suppressClick = false;
                });

                if (start === task.start && end === task.end) {
                    return;
                }

                // 開始日だけ・終了日だけのタスクは、入っていなかった側を空のまま送る
                // 端を動かしたときは、動かした側には必ず入れる（終了日側を伸ばせば終了日が入る）
                const body = {
                    _method: 'PUT',
                    started_on: edge === 'start' || (edge === 'move' && task.startedOn) ? start : task.startedOn,
                    ended_on: edge === 'end' || (edge === 'move' && task.endedOn) ? end : task.endedOn,
                };

                // 返事を待たずに画面を変え、あとでボードごと取り直す
                Object.assign(task, { start, end, startedOn: body.started_on, endedOn: body.ended_on, due: body.ended_on });

                post(task.periodUrl, body)
                    .then(() => window.dispatchEvent(new CustomEvent('board-refresh')))
                    .catch(() => location.reload());
            };

            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
        },

        open(task) {
            if (this.suppressClick) {
                return;
            }

            if (task.url) {
                window.dispatchEvent(new CustomEvent('open-task', { detail: { url: task.url } }));
            }
        },
    };
});

/**
 * タスクの期間のカレンダー
 *
 * 1回目に押した日が開始、2回目が終了。開始より前を押したら、その日を開始に選び直す。
 * 両方決まっているときに押すと、最初から選び直す。
 */
Alpine.data('periodPicker', (savedStart, savedEnd) => {
    const opened = new Date(`${savedStart ?? savedEnd ?? ymd(new Date())}T00:00:00`);

    const monthOf = (year, month) => {
        const first = new Date(year, month, 1);
        const count = new Date(year, month + 1, 0).getDate();

        return {
            label: `${first.getFullYear()}年${first.getMonth() + 1}月`,
            blanks: Array.from({ length: first.getDay() }, (_, index) => index),
            days: Array.from({ length: count }, (_, index) => ({
                number: index + 1,
                date: ymd(new Date(year, month, index + 1)),
            })),
        };
    };

    return {
        start: savedStart,
        end: savedEnd,
        hovered: null,
        // テンプレートの x-for の month と名前がぶつからないようにする
        shownYear: opened.getFullYear(),
        shownMonth: opened.getMonth(),

        get months() {
            return [monthOf(this.shownYear, this.shownMonth), monthOf(this.shownYear, this.shownMonth + 1)];
        },

        get dirty() {
            return this.start !== savedStart || this.end !== savedEnd;
        },

        shift(months) {
            const moved = new Date(this.shownYear, this.shownMonth + months, 1);

            this.shownYear = moved.getFullYear();
            this.shownMonth = moved.getMonth();
        },

        pick(date) {
            if (this.start && ! this.end && date >= this.start) {
                this.end = date;
            } else {
                this.start = date;
                this.end = null;
            }
        },

        clear() {
            this.start = null;
            this.end = null;
        },

        dayClass(date) {
            if (date === this.start || date === this.end) {
                return 'bg-sky-500 text-white';
            }

            // 終了を選ぶ前は、マウスのある日までを選ぶ範囲として見せる
            const last = this.end ?? (this.start ? this.hovered : null);

            if (this.start && last && date > this.start && date < last) {
                return 'bg-sky-100 text-sky-700';
            }

            return date === ymd(new Date())
                ? 'text-slate-700 ring-1 ring-inset ring-sky-500 hover:bg-sky-50'
                : 'text-slate-700 hover:bg-sky-50';
        },
    };
});

/**
 * タスクの移動先を選ぶダイアログ
 *
 * 他のプロジェクトへも動かせる。候補は他の人の変更があるので、開くたびに取り直す。
 */
Alpine.data('moveDialog', (targetsUrl, currentProjectId) => ({
    name: '',
    action: '',
    listId: null,
    projects: [],
    projectId: null,
    targetListId: null,
    loading: false,

    get listOptions() {
        const project = this.projects.find((candidate) => candidate.id === this.projectId);

        return (project?.lists ?? []).filter((list) => list.id !== this.listId);
    },

    get canSubmit() {
        return ! this.loading && Boolean(this.targetListId);
    },

    async open({ name, action, listId }) {
        Object.assign(this, { name, action, listId, projects: [], projectId: null, targetListId: null, loading: true });
        this.$refs.dialog.showModal();

        const response = await fetch(targetsUrl, { headers: { Accept: 'application/json' } });

        if (! response.ok) {
            location.reload();

            return;
        }

        this.projects = await response.json();
        this.loading = false;

        // 選択肢が描かれてからでないと select に値が入らない
        await this.$nextTick();
        this.projectId = currentProjectId;
        this.pickList();
    },

    async pickList() {
        await this.$nextTick();
        this.targetListId = this.listOptions[0]?.id ?? null;
    },
}));

/**
 * 未読の通知があるタスクとプロジェクト
 *
 * 左のリスト・ボードのカード・カレンダーの帯に印を出すのに使う。ベル（notifications）が件数と一緒に取り直す。
 * タスクを開くと既読になり、取り直したところで印が消える。
 */
Alpine.store('unread', {
    tasks: [],
    projects: [],

    set({ tasks, projects }) {
        this.tasks = tasks;
        this.projects = projects;

        // 「未読あり」で絞り込んでいるときは、カードの出し分けもやり直す
        if (Alpine.store('boardFilter').unread) {
            Alpine.store('boardFilter').apply();
        }
    },

    hasTask(id) {
        return this.tasks.includes(Number(id));
    },

    hasProject(id) {
        return this.projects.includes(Number(id));
    },

    hasAnyProject(ids) {
        return ids.some((id) => this.hasProject(id));
    },
});

/**
 * 通知のベル
 *
 * メンションやフォローしたタスクの動きがあると合図が届くので、件数を取り直す。
 */
Alpine.data('notifications', (initialCount, initialUnread, userId, url, readAllUrl) => ({
    count: initialCount,
    bellOpen: false,
    html: '',

    init() {
        Alpine.store('unread').set(initialUnread);
        window.Echo.private(`users.${userId}`).listen('.notification.received', () => this.refresh());
    },

    async refresh() {
        const response = await fetch(url, { headers: { Accept: 'application/json' } });

        if (response.ok) {
            const { unread, ...data } = await response.json();

            Object.assign(this, data);
            Alpine.store('unread').set(unread);
        }
    },

    toggle() {
        this.bellOpen = ! this.bellOpen;

        if (this.bellOpen) {
            this.refresh();
        }
    },

    async readAll() {
        await post(readAllUrl, {});
        await this.refresh();
    },
}));

/**
 * タスクの検索（ナビの検索欄）
 *
 * 打つたびに少し待ってから結果の HTML を取り直す（古い問い合わせは取り消す）。上下キーで選び、Enter で開く。
 * 入力欄や文章の編集中でなければ、「/」でどこからでも検索欄に入れる。
 */
Alpine.data('taskSearch', (url) => ({
    q: '',
    html: '',
    open: false,
    active: -1,
    timer: null,
    controller: null,

    init() {
        window.addEventListener('keydown', (event) => {
            if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
                return;
            }

            if (event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) {
                return;
            }

            event.preventDefault();
            this.$refs.input.focus();
            this.$refs.input.select();
        });
    },

    search() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.fetch(), 200);
    },

    async fetch() {
        const q = this.q.trim();

        this.controller?.abort();

        if (q === '') {
            this.html = '';
            this.active = -1;

            return;
        }

        this.controller = new AbortController();

        try {
            const response = await fetch(`${url}?q=${encodeURIComponent(q)}`, { signal: this.controller.signal });

            if (! response.ok) {
                return;
            }

            this.html = await response.text();
            this.open = true;
            this.active = 0;
            this.$nextTick(() => this.mark());
        } catch (error) {
            if (error.name !== 'AbortError') {
                throw error;
            }
        }
    },

    items() {
        return [...this.$refs.results.querySelectorAll('[data-search-item]')];
    },

    mark() {
        this.items().forEach((item, index) => {
            item.dataset.active = String(index === this.active);

            if (index === this.active) {
                item.scrollIntoView({ block: 'nearest' });
            }
        });
    },

    move(step) {
        const count = this.items().length;

        if (count === 0) {
            return;
        }

        this.open = true;
        this.active = (this.active + step + count) % count;
        this.mark();
    },

    go() {
        const item = this.items()[this.active];

        if (item) {
            window.location.href = item.href;
        }
    },

    close() {
        if (this.open) {
            this.open = false;
            this.$refs.input.blur();
        }
    },
}));

/**
 * タスクの詳細
 *
 * 中身はサーバーが組み立てる。data-task-form の送信は画面遷移させず、返ってきた中身で差し替える。
 * 閉じたら、変更があればボードを取り直す。
 */
// マウスを押してから離すまでの間に中身を差し替えると、押したボタンが消えてクリックが届かない。離すまで待つために覚えておく
let pointerPressed = false;

window.addEventListener('pointerdown', () => { pointerPressed = true; }, true);
['pointerup', 'pointercancel', 'dragend'].forEach((name) => window.addEventListener(name, () => { pointerPressed = false; }, true));

const pointerReleased = () => new Promise((resolve) => {
    const check = () => (pointerPressed ? setTimeout(check, 20) : setTimeout(resolve));

    check();
});

Alpine.data('taskDialog', (openUrl) => ({
    url: null,
    error: '',
    changed: false,
    labelDraft: null,
    pressedOutside: false,
    sending: Promise.resolve(),

    init() {
        if (openUrl) {
            this.open(openUrl);
        }
    },

    async reload() {
        const response = await fetch(this.url, { headers: { Accept: 'text/html' } });

        if (response.ok) {
            this.changed = true;
            this.$refs.body.innerHTML = await response.text();
        }
    },

    async open(url) {
        this.url = url;
        this.error = '';
        this.labelDraft = null;
        this.$refs.body.innerHTML = '<p class="p-6 text-sm text-slate-400">読み込み中…</p>';
        this.$refs.dialog.showModal();

        const response = await fetch(url, { headers: { Accept: 'text/html' } });

        // 他の人がアーカイブしたり動かしたりしたばかりのとき
        if (! response.ok) {
            this.close();

            return;
        }

        this.$refs.body.innerHTML = await response.text();

        // 開いたタスクの通知は既読になるので、ベルの件数を取り直す
        window.dispatchEvent(new CustomEvent('notifications-refresh'));
    },

    close() {
        this.$refs.dialog.close();
    },

    // 入力欄を閉じると枠が縮み、枠の中を押したのに離したときには外になることがある。
    // 押した瞬間に外だったときだけ閉じる
    pressed({ clientX, clientY }) {
        const { left, right, top, bottom } = this.$refs.dialog.getBoundingClientRect();

        this.pressedOutside = clientX < left || clientX > right || clientY < top || clientY > bottom;
    },

    backdrop() {
        if (this.pressedOutside) {
            this.close();
        }

        this.pressedOutside = false;
    },

    closed() {
        if (this.changed) {
            this.changed = false;
            window.dispatchEvent(new CustomEvent('board-refresh'));
        }
    },

    submit(event) {
        const form = event.target.closest('[data-task-form]');

        if (! form || event.defaultPrevented) {
            return;
        }

        event.preventDefault();

        // 外を押して保存したときは、押した先の送信も続けて来る。古い中身で上書きしないよう、来た順に1つずつ送る
        const body = new FormData(form, event.submitter);

        this.sending = this.sending.then(() => this.send(form, body)).catch(() => {
            this.error = '保存できませんでした。画面を読み込み直してください。';
        });
    },

    async send(form, body) {
        this.error = '';

        const response = await fetch(form.action, {
            method: 'POST',
            headers: {
                'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content ?? '',
                Accept: 'application/json',
            },
            body,
        });

        if (response.status === 422) {
            const { errors } = await response.json();

            this.error = Object.values(errors)[0][0];

            return;
        }

        if (! response.ok) {
            this.error = '保存できませんでした。画面を読み込み直してください。';

            return;
        }

        const html = await response.text();

        await pointerReleased();

        // 待っている間に別の項目を書き始めていたら、差し替えたあとに続きから書けるようにする
        const active = this.$refs.body.contains(document.activeElement) ? document.activeElement : null;
        const resume = active?.matches('[data-resume]') && active.form !== form ? { id: active.id, value: active.value } : null;
        const refocus = form.contains(active) ? form.dataset.refocus : null;

        this.changed = true;
        this.$refs.body.innerHTML = html;

        // 閉じるボタンを押してフォーカスが外れたときは、保存が終わる前に閉じている
        if (! this.$refs.dialog.open) {
            this.closed();
        }

        if (refocus) {
            this.$refs.body.querySelector(refocus)?.focus();
        }

        if (resume) {
            await this.$nextTick();

            const input = document.getElementById(resume.id);

            input?.dispatchEvent(new CustomEvent('resume-edit', { bubbles: true }));
            await this.$nextTick();

            if (input) {
                input.value = resume.value;
                input.focus();
            }
        }
    },
}));

window.Alpine = Alpine;

/**
 * 発行したパスワードの一覧を CSV で保存する
 *
 * サーバーには平文を残さないので、画面が持っている分をその場でファイルにする。
 */
Alpine.data('issuedPasswords', (rows) => ({
    download() {
        const quote = (value) => `"${String(value).replaceAll('"', '""')}"`;
        const lines = [
            ['名前', 'メールアドレス', 'パスワード'],
            ...rows.map((row) => [row.name, row.email, row.password]),
        ].map((line) => line.map(quote).join(','));

        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv' }));
        link.download = 'issued-passwords.csv';
        link.click();
        URL.revokeObjectURL(link.href);
    },
}));

Alpine.plugin(collapse);
Alpine.start();

/**
 * Echo exposes an expressive API for subscribing to channels and listening
 * for events that are broadcast by Laravel. Echo and event broadcasting
 * allow your team to quickly build robust real-time web applications.
 */

