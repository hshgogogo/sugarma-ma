import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { ProjectCard } from "@/components/project-card";
import { useCurrentUser } from "@/lib/role-context";
import { fetchProjects } from "@/lib/api";
import { Empty, Typography } from "@douyinfe/semi-ui";
import { IconLock } from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import type { Project, Member, Task } from "@/lib/types";

const { Title, Text } = Typography;

type ProjectWithStats = Project & { owner: Member; tasks: Task[]; taskCount: number; avgProgress: number; overdueCount: number };

export const Route = createFileRoute("/projects/")({
  component: ProjectsList,
});

function ProjectsList() {
  const { currentUserId, role } = useCurrentUser();
  const [projects, setProjects] = useState<ProjectWithStats[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchProjects()
      .then(setProjects)
      .catch((err) => setError(err.message));
  }, []);

  const visible = role === "Admin" ? projects : projects.filter((p) => p.ownerId === currentUserId);

  if (error) {
    return (
      <AppShell>
        <div style={{ padding: 24 }}>
          <Empty description={`加载失败: ${error}`} />
        </div>
      </AppShell>
    );
  }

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
                <ProjectCard project={p} owner={p.owner} tasks={p.tasks} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
