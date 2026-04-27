import { Card, Typography } from "@douyinfe/semi-ui";
import { Avatar } from "./avatar";
import { ProgressBar } from "./status";
import { tasks, memberMap, isOverdue } from "@/lib/mock";
import type { Project } from "@/lib/types";

const { Text } = Typography;

interface ProjectCardProps {
  project: Project;
}

export function ProjectCard({ project }: ProjectCardProps) {
  const owner = memberMap[project.ownerId];
  const pTasks = tasks.filter((t) => t.projectId === project.id);
  const avg = pTasks.length
    ? Math.round(pTasks.reduce((s, t) => s + t.progress, 0) / pTasks.length)
    : 0;
  const overdue = pTasks.filter((t) => isOverdue(t.dueDate, t.status)).length;

  return (
    <Card
      style={{
        borderRadius: 8,
        cursor: "pointer",
        transition: "border-color 0.2s, box-shadow 0.2s",
      }}
      shadows="hover"
      bodyStyle={{ padding: 16 }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <Text type="tertiary" size="small" style={{ fontFamily: "monospace" }}>
            {project.code}
          </Text>
          <div
            style={{
              fontSize: 15,
              fontWeight: 600,
              marginTop: 2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {project.name}
          </div>
          <Text
            type="tertiary"
            size="small"
            style={{
              marginTop: 4,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {project.description}
          </Text>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div
            style={{
              fontSize: 24,
              fontWeight: 600,
              color: "var(--semi-color-primary)",
              fontVariantNumeric: "tabular-nums",
              letterSpacing: "-0.02em",
            }}
          >
            {avg}%
          </div>
        </div>
      </div>

      <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 6 }}>
        <ProgressBar value={avg} />
      </div>

      <div
        style={{
          marginTop: 12,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={owner.id} size="small" />
          <Text type="tertiary" size="small">{owner.name}</Text>
          <Text type="tertiary" size="small">·</Text>
          <Text type="tertiary" size="small">
            {project.startDate} → {project.endDate}
          </Text>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Text type="tertiary" size="small">
            {pTasks.length} 任务
          </Text>
          {overdue > 0 && (
            <Text size="small" style={{ color: "var(--semi-color-danger)", fontWeight: 600 }}>
              {overdue} 逾期
            </Text>
          )}
        </div>
      </div>
    </Card>
  );
}
