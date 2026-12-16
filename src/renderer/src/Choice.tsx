import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface ChoiceProps<T extends string> {
  label: string;
  value: string;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  placeholder?: string;
  onOpenChange?: (open: boolean) => void;
}

export function Choice<T extends string>({ label, value, options, onChange, placeholder, onOpenChange }: ChoiceProps<T>) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const selected = options.findIndex((item) => item.value === value);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const list = popup.current!;
    list.showPopover();
    onOpenChange?.(true);
    const position = () => {
      const rect = button.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < Math.min(260, list.scrollHeight + 2) && above > below;
      const width = Math.min(Math.max(rect.width, 122), window.innerWidth - 16);
      list.style.width = `${width}px`;
      list.style.left = `${Math.min(rect.left, window.innerWidth - width - 8)}px`;
      list.style.maxHeight = `${Math.min(260, up ? above : below)}px`;
      list.style.top = `${up ? rect.top - list.offsetHeight - 5 : rect.bottom + 5}px`;
    };
    position();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!button.contains(target) && !list.contains(target)) setActive(null);
    };
    const scroll = (event: Event) => {
      if (event.target !== list) setActive(null);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', position);
    return () => {
      list.hidePopover();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', position);
      onOpenChange?.(false);
    };
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    const list = popup.current;
    if (!list || active === null) return;
    const row = list.children[active] as HTMLElement | undefined;
    if (!row) return;
    const bottom = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active]);

  function choose(index: number) {
    setActive(null);
    trigger.current?.focus();
    if (options[index] && index !== selected) onChange(options[index].value);
  }

  return <>
    <button ref={trigger} type="button" className="choiceTrigger" role="combobox" data-floating-trigger="true"
      aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="listbox" data-value={value}
      aria-activedescendant={active !== null && options[active] ? `${id}-${active}` : undefined}
      onClick={() => setActive(open ? null : Math.max(0, selected))}
      onKeyDown={(event) => {
        if (event.key === 'Tab') { setActive(null); return; }
        if (event.key === 'Escape' && !open) return;
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(event.key)) return;
        event.stopPropagation();
        event.preventDefault();
        if (event.key === 'Escape') setActive(null);
        else if (event.key === 'Home') setActive(0);
        else if (event.key === 'End') setActive(Math.max(0, options.length - 1));
        else if (active === null) setActive(Math.max(0, selected));
        else if (event.key === 'Enter' || event.key === ' ') choose(active);
        else setActive(Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
      }}>
      <span>{options[selected]?.label ?? placeholder}</span><ChevronDown size={15} />
    </button>
    {open && <div ref={popup} popover="manual" className="choiceMenu" role="listbox" id={id} aria-label={label}
      data-floating-root="true" onMouseDown={(event) => event.preventDefault()}>
      {options.map((item, index) => <div key={item.value} id={`${id}-${index}`} role="option" aria-selected={index === selected}
        data-active={index === active} onClick={(event) => { event.preventDefault(); choose(index); }}>
        {item.label}{index === selected && <Check size={15} />}
      </div>)}
      {!options.length && <p>暂无可选项</p>}
    </div>}
  </>;
}
