import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { cva } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { Check, Copy, X, TriangleAlert, Minus } from "lucide-react";
import type { Counts, LogState, Rule } from "./types";
import { diffRules, display, fields, labels } from "./lib";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
const buttonVariants = cva("button", {
  variants: {
    variant: {
      default: "",
      primary: "button-primary",
      ghost: "button-ghost",
      danger: "button-danger",
    },
    size: { default: "", small: "button-small", icon: "button-icon" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
export function Button({
  variant = "default",
  size = "default",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: "default" | "small" | "icon";
}) {
  return (
    <button
      type="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
export function Badge({
  state,
  children,
}: {
  state: LogState;
  children?: ReactNode;
}) {
  return (
    <span className={`badge ${state}`}>
      {state === "pending" ? (
        <Minus size={12} aria-hidden="true" />
      ) : (
        <TriangleAlert size={12} aria-hidden="true" />
      )}
      {children ?? labels[state]}
    </span>
  );
}
export function CountsView({
  counts,
  stateLabels = labels,
}: {
  counts: Counts;
  stateLabels?: typeof labels;
}) {
  return (
    <div className="counts">
      {(["unmatched", "pending", "hit"] as const).map((s) => (
        <Badge key={s} state={s}>
          {stateLabels[s]} <b>{counts[s].toLocaleString()}</b>
        </Badge>
      ))}
    </div>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return children ? (
    <div
      role="status"
      aria-live="polite"
      className={cn("notice", error && "notice-error")}
    >
      {children}
    </div>
  ) : null;
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-symbol">∅</span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  children,
  actions,
  wide = false,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector(".modal-body")?.scrollTo(0, 0);
    } else if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={cn("modal", wide && "modal-wide")}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-header">
        <div>
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <h2 id={id}>{title}</h2>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="关闭弹窗"
          title="关闭并保留草稿"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} />
        </Button>
      </div>
      <div className="modal-body">{children}</div>
      {actions && <div className="modal-footer">{actions}</div>}
    </dialog>
  );
}
export function JsonBlock({ value }: { value: unknown }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setCopied(false);
    setFailed(false);
  }, [value]);
  return (
    <div className="code-block">
      <div className="code-header">
        <span>JSON</span>
        <Button
          size="small"
          variant="ghost"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                JSON.stringify(value, null, 2),
              );
              setCopied(true);
            } catch {
              setFailed(true);
            }
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "已复制" : failed ? "请手动复制" : "复制"}
        </Button>
      </div>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}
export function RuleDiff({ before, after }: { before: Rule[]; after: Rule[] }) {
  const diff = diffRules(before, after);
  if (!diff.length) return <p className="muted">规则内容一致，无需应用。</p>;
  return (
    <div className="diff-list">
      {diff.map((item) => (
        <section className="diff-card" key={item.id}>
          <header>
            <span className="diff-kind">{item.kind}</span>
            <code>{item.id}</code>
          </header>
          {item.changes.map((change) => (
            <div className="diff-field" key={change.key}>
              <span>{fields[change.key]}</span>
              <pre className="diff-before">{display(change.before)}</pre>
              <pre className="diff-after">{display(change.after)}</pre>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
