import * as Primitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// Prefix every value so an empty query filter remains a valid selectable item.
const encode = (value: string | number) => `value:${value}`;
export function Select({
  value,
  onValueChange,
  children,
  "aria-label": label,
  disabled,
}: {
  value: string | number;
  onValueChange: (value: string) => void;
  children: ReactNode;
  "aria-label": string;
  disabled?: boolean;
}) {
  return (
    <Primitive.Root
      value={encode(value)}
      onValueChange={(next) => onValueChange(next.slice(6))}
      disabled={disabled}
    >
      <Primitive.Trigger className="select-trigger" aria-label={label}>
        <Primitive.Value />
        <Primitive.Icon>
          <ChevronDown size={14} />
        </Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          className="select-content"
          position="popper"
          sideOffset={5}
          collisionPadding={12}
        >
          <Primitive.ScrollUpButton className="select-scroll">
            <ChevronUp size={14} />
          </Primitive.ScrollUpButton>
          <Primitive.Viewport className="select-viewport">
            {children}
          </Primitive.Viewport>
          <Primitive.ScrollDownButton className="select-scroll">
            <ChevronDown size={14} />
          </Primitive.ScrollDownButton>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
export function SelectOption({
  value,
  children,
}: {
  value: string | number;
  children: ReactNode;
}) {
  return (
    <Primitive.Item className="select-option" value={encode(value)}>
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator className="select-check">
        <Check size={13} />
      </Primitive.ItemIndicator>
    </Primitive.Item>
  );
}

export function MultiSelect({
  values,
  options,
  onToggle,
  onClear,
  "aria-label": label,
}: {
  values: string[];
  options: { value: string; label: string }[];
  onToggle: (value: string) => void;
  onClear: () => void;
  "aria-label": string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div
      className="multi-select"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          ref.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        type="button"
        className="select-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span>
          {values.length ? `已选 ${values.length} 条规则` : "全部规则"}
        </span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          id={id}
          className="select-content multi-select-content"
          role="group"
          aria-label={label}
        >
          <label className="select-option">
            <input
              type="checkbox"
              checked={!values.length}
              onChange={onClear}
            />
            全部规则
          </label>
          {options.map((option) => (
            <label className="select-option" key={option.value}>
              <input
                type="checkbox"
                checked={values.includes(option.value)}
                onChange={() => onToggle(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
