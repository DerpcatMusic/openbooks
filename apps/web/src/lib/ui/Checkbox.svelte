<script lang="ts">
  // Native checkbox with a clickable label and optional description. Bind `checked`. `indeterminate` for "some selected".
  let {
    label,
    checked = $bindable(false),
    indeterminate = false,
    description,
    disabled = false,
    onchange,
    class: cls = "",
  }: { label: string; checked?: boolean; indeterminate?: boolean; description?: string; disabled?: boolean; onchange?: (checked: boolean) => void; class?: string } = $props();
  const id = $props.id();
</script>

<div data-ui="checkbox" class={["flex min-w-0 items-start gap-2", disabled && "opacity-40", cls]}>
  <input
    id="{id}-c"
    type="checkbox"
    bind:checked
    {indeterminate}
    {disabled}
    aria-describedby={description ? `${id}-d` : undefined}
    onchange={e => onchange?.(e.currentTarget.checked)}
    class="mt-0 size-4 shrink-0 cursor-pointer rounded accent-accent disabled:cursor-default" />
  <div class="min-w-0">
    <label for="{id}-c" class="cursor-pointer text-m text-ink">{label}</label>
    {#if description}<p id="{id}-d" class="text-s text-sub">{description}</p>{/if}
  </div>
</div>
