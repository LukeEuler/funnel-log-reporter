import * as Primitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";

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
