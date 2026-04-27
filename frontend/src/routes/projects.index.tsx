import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { projects, tasks, memberMap, isOverdue } from "@/lib/mock";
import { ProgressBar, StatusBadge } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { useCurrentUser } from "@/lib/role-context";
import { Card, Empty, Typography, Tag } from "@douyinfe/semi-ui";
import { IconLock, IconChevronRight } from "@douyinfe/semi-icons";

const { Title, Text } = Typography;

export const Route = createFileRoute("/projects/")({
  component: ProjectsList,
});

function ProjectsList() {
  const { currentUserId, role } = useCurrentUser();
  const visible = role === "Admin" ? projects : projects.filter((p) => p.ownerId === currentUserId);

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1400, display: "flex", flexDirection: "column", gap: 16 }}
      >
        <header>
          <Title heading={4} style={{ margin: 0 }}>
            项目看板
          </Title>
          <Text type="tertiary" size="small" style={{ marginTop: 2, display: "block" }}>
            {role === "Admin" ? "全部项目（管理员视角）" : "我负责的项目"}
          </Text>
        </header>

        {visible.length === 0 ? (
          <Empty image={<IconLock size="extra-large" />} description="你当前角色无可见项目" />
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(480px, 1fr))",
              gap: 12,
            }}
          >
            {visible.map((p) => {
              const pTasks = tasks.filter((t) => t.projectId === p.id);
              const avg = pTasks.length
                ? Math.round(pTasks.reduce((s, t) => s + t.progress, 0) / pTasks.length)
                : 0;
              const overdue = pTasks.filter((t) => isOverdue(t.dueDate, t.status)).length;
              const owner = memberMap[p.ownerId];
              return (
                <Link
                  key={p.id}
                  to="/projects/$projectId"
                  params={{ projectId: p.id }}
                  style={{ textDecoration: "none", color: "inherit" }}
                >
                  <Card
                    style={{
                      borderRadius: 8,
                      cursor: "pointer",
                      transition: "border-color 0.2s, box-shadow 0.2s",
                    }}
                    shadows="hover"
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <Text type="tertiary" size="small" style={{ fontFamily: "monospace" }}>
                          {p.code}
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
                          {p.name}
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
                          {p.description}
                        </Text>
                      </div>
                      <IconChevronRight
                        size="small"
                        style={{ color: "var(--semi-color-text-2)", flexShrink: 0, marginTop: 4 }}
                      />
                    </div>
                    <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 6 }}>
                      <ProgressBar value={avg} />
                      <Text size="small" strong style={{ fontVariantNumeric: "tabular-nums" }}>
                        {avg}%
                      </Text>
                    </div>
                    <div
                      style={{
                        marginTop: 10,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Avatar userId={owner.id} size="small" />
                        <Text type="tertiary" size="small">
                          {owner.name}
                        </Text>
                        <Text type="tertiary" size="small">
                          ·
                        </Text>
                        <Text type="tertiary" size="small">
                          {p.startDate} → {p.endDate}
                        </Text>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Text type="tertiary" size="small">
                          {pTasks.length} 任务
                        </Text>
                        {overdue > 0 && (
                          <Text
                            size="small"
                            style={{ color: "var(--semi-color-danger)", fontWeight: 600 }}
                          >
                            {overdue} 逾期
                          </Text>
                        )}
                      </div>
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
