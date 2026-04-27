import { Card, Tag, Typography } from "@douyinfe/semi-ui";
import { IconCalendar, IconAlertCircle } from "@douyinfe/semi-icons";
import { Avatar } from "./avatar";
import { StatusBadge, PriorityBadge, ProgressBar } from "./status";
import { memberMap, projectMap, isOverdue } from "@/lib/mock";
import type { Task } from "@/lib/types";

const { Text } = Typography;

interface TaskCardProps {
  task: Task;
}

export function TaskCard({ task }: TaskCardProps) {
  const overdue = isOverdue(task.dueDate, task.status);
  const assignee = memberMap[task.assigneeId];
  const project = projectMap[task.projectId];

  return (
    <Card
      style={{ borderRadius: 8, borderLeft: overdue ? "3px solid var(--semi-color-danger)" : undefined }}
      bodyStyle={{ padding: 16 }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <PriorityBadge p={task.priority} />
            <Text strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {task.title}
            </Text>
          </div>

          <Text type="tertiary" size="small" style={{ display: "block", marginBottom: 12 }}>
            {project.code} · {project.name}
          </Text>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <Avatar userId={assignee.id} size="small" />
              <Text type="tertiary" size="small">{assignee.name}</Text>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <IconCalendar size="small" style={{ color: overdue ? "var(--semi-color-danger)" : "var(--semi-color-text-2)" }} />
              <Text
                size="small"
                style={{ color: overdue ? "var(--semi-color-danger)" : undefined, fontWeight: overdue ? 600 : undefined }}
              >
                {task.dueDate}
              </Text>
              {overdue && <IconAlertCircle size="small" style={{ color: "var(--semi-color-danger)" }} />}
            </div>

            <StatusBadge status={task.status} overdue={overdue} />
          </div>
        </div>

        <div style={{ flexShrink: 0, width: 100, paddingTop: 4 }}>
          <ProgressBar value={task.progress} />
          <Text
            type="tertiary"
            size="small"
            style={{ display: "block", textAlign: "right", marginTop: 4, fontVariantNumeric: "tabular-nums" }}
          >
            {task.progress}%
          </Text>
        </div>
      </div>
    </Card>
  );
}
