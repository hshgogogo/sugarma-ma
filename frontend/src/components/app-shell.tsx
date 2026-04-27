import { useLocation, useNavigate, Link } from "@tanstack/react-router";
import { useCurrentUser } from "@/lib/role-context";
import { Layout, Typography } from "@douyinfe/semi-ui";
import {
  IconHome,
  IconFolder,
  IconShield,
  IconBolt,
} from "@douyinfe/semi-icons";

import type { Role } from "@/lib/types";

const { Content } = Layout;
const { Text } = Typography;

const NAV_BG = "#ffffff";
const NAV_ACTIVE = "var(--semi-color-primary)";
const NAV_TEXT_SECONDARY = "var(--semi-color-text-2)";

const navConfig: {
  to: string;
  label: string;
  itemKey: string;
  icon: typeof IconHome;
  roles: Role[];
}[] = [
  {
    to: "/",
    label: "工作台",
    itemKey: "dashboard",
    icon: IconHome,
    roles: ["Admin", "ProjectOwner", "TaskOwner"],
  },
  {
    to: "/projects",
    label: "项目",
    itemKey: "projects",
    icon: IconFolder,
    roles: ["Admin", "ProjectOwner"],
  },
  {
    to: "/admin",
    label: "管理",
    itemKey: "admin",
    icon: IconShield,
    roles: ["Admin"],
  },
  {
    to: "/bot",
    label: "助理",
    itemKey: "bot",
    icon: IconBolt,
    roles: ["Admin", "ProjectOwner", "TaskOwner"],
  },
];

function pathToItemKey(pathname: string): string {
  if (pathname === "/") return "dashboard";
  if (pathname.startsWith("/projects")) return "projects";
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/bot")) return "bot";
  return "dashboard";
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { role } = useCurrentUser();
  const location = useLocation();
  const navigate = useNavigate();
  const activeKey = pathToItemKey(location.pathname);

  return (
    <Layout style={{ minHeight: "100vh", background: "var(--semi-color-bg-0)" }}>
      <Content style={{ flex: 1, minWidth: 0, paddingBottom: 56 }}>
        {children}
      </Content>

      {/* Bottom tab bar — replaces sidebar for Feishu H5 container */}
      <nav
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: 56,
          background: NAV_BG,
          borderTop: "1px solid var(--semi-color-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-around",
          zIndex: 100,
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {navConfig
          .filter((n) => n.roles.includes(role))
          .map((n) => {
            const isActive = activeKey === n.itemKey;
            return (
              <Link
                key={n.itemKey}
                to={n.to}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 2,
                  textDecoration: "none",
                  flex: 1,
                  padding: "4px 0",
                }}
                onClick={(e: React.MouseEvent) => {
                  e.preventDefault();
                  navigate({ to: n.to });
                }}
              >
                <n.icon
                  size="large"
                  style={{ color: isActive ? NAV_ACTIVE : NAV_TEXT_SECONDARY }}
                />
                <Text
                  size="small"
                  style={{
                    color: isActive ? NAV_ACTIVE : NAV_TEXT_SECONDARY,
                    fontWeight: isActive ? 600 : 400,
                    fontSize: 11,
                  }}
                >
                  {n.label}
                </Text>
              </Link>
            );
          })}
      </nav>
    </Layout>
  );
}
