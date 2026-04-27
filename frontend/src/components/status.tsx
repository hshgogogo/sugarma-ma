import { Tag, Progress } from "@douyinfe/semi-ui";
import type { TaskStatus } from "@/lib/types";

const statusConfig: Record<
  TaskStatus | "overdue",
  { label: string; color: "grey" | "blue" | "green" | "orange" | "red" }
> = {
  todo: { label: "待开始", color: "grey" },
  doing: { label: "进行中", color: "blue" },
  done: { label: "已完成", color: "green" },
  blocked: { label: "阻塞", color: "orange" },
  overdue: { label: "已逾期", color: "red" },
};

export function StatusBadge({ status, overdue }: { status: TaskStatus; overdue?: boolean }) {
  const key = overdue && status !== "done" ? "overdue" : status;
  const cfg = statusConfig[key];
  return (
    <Tag color={cfg.color} size="small">
      {cfg.label}
    </Tag>
  );
}

export function PriorityBadge({ p }: { p: "P0" | "P1" | "P2" }) {
  const color = p === "P0" ? "red" : p === "P1" ? "orange" : "grey";
  return (
    <Tag color={color} size="small" style={{ fontWeight: 700, letterSpacing: "0.05em" }}>
      {p}
    </Tag>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  const strokeColor =
    v >= 100
      ? "var(--semi-color-success)"
      : v >= 60
        ? "var(--semi-color-primary)"
        : v >= 30
          ? "var(--semi-color-warning)"
          : "var(--semi-color-tertiary)";
  return (
    <div>
      <Progress
        percent={v}
        size="small"
        showInfo={false}
        stroke={strokeColor}
        style={{ height: 6 }}
      />
    </div>
  );
}
