{{-- 複製する範囲の1つ（duplicate-dialog の x-data の中で使う） --}}
<label class="relative flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 transition hover:bg-slate-50 {{ $class }}"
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
