import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { projects } from "@/lib/mock";
import { ProjectCard } from "@/components/project-card";
import { useCurrentUser } from "@/lib/role-context";
import { Empty, Typography } from "@douyinfe/semi-ui";
import { IconLock } from "@douyinfe/semi-icons";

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
            {visible.map((p) => (
              <Link
                key={p.id}
                to="/projects/$projectId"
                params={{ projectId: p.id }}
                style={{ textDecoration: "none", color: "inherit" }}
              >
                <ProjectCard project={p} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
