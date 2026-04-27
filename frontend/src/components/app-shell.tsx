import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCurrentUser } from "@/lib/role-context";
import { members } from "@/lib/mock";
import {
  Layout,
  Nav,
  Avatar,
  Select,
  Input,
  Button,
  Breadcrumb,
  Tooltip,
  Typography,
  Tag,
} from "@douyinfe/semi-ui";
import {
  IconHome,
  IconFolder,
  IconShield,
  IconBolt,
  IconSearch,
  IconBell,
  IconSetting,
  IconHelpCircle,
  IconUser,
} from "@douyinfe/semi-icons";

import type { Role } from "@/lib/types";
import { useState } from "react";

const { Sider, Header, Content } = Layout;
const { Text } = Typography;

const SIDEBAR_BG = "#1f2329";
const SIDEBAR_TEXT = "rgba(255,255,255,0.90)";
const SIDEBAR_TEXT_SECONDARY = "rgba(255,255,255,0.55)";
const SIDEBAR_BORDER = "rgba(255,255,255,0.06)";

const navConfig: {
  to: string;
  label: string;
  itemKey: string;
  icon: typeof IconHome;
  roles: Role[];
  breadcrumb: string[];
}[] = [
  {
    to: "/",
    label: "我的工作台",
    itemKey: "dashboard",
    icon: IconHome,
    roles: ["Admin", "ProjectOwner", "TaskOwner"],
    breadcrumb: ["工作台"],
  },
  {
    to: "/projects",
    label: "项目看板",
    itemKey: "projects",
    icon: IconFolder,
    roles: ["Admin", "ProjectOwner"],
    breadcrumb: ["项目"],
  },
  {
    to: "/admin",
    label: "管理员工作台",
    itemKey: "admin",
    icon: IconShield,
    roles: ["Admin"],
    breadcrumb: ["管理"],
  },
  {
    to: "/bot",
    label: "机器人助理",
    itemKey: "bot",
    icon: IconBolt,
    roles: ["Admin", "ProjectOwner", "TaskOwner"],
    breadcrumb: ["助理"],
  },
];

function pathToItemKey(pathname: string): string {
  if (pathname === "/") return "dashboard";
  if (pathname.startsWith("/projects")) return "projects";
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/bot")) return "bot";
  return "dashboard";
}

function getBreadcrumbRoutes(pathname: string): string[] {
  const key = pathToItemKey(pathname);
  const config = navConfig.find((n) => n.itemKey === key);
  return config?.breadcrumb ?? ["工作台"];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { currentUserId, setCurrentUserId, role } = useCurrentUser();
  const location = useLocation();
  const navigate = useNavigate();
  const me = members.find((m) => m.id === currentUserId)!;
  const [collapsed, setCollapsed] = useState(false);

  const activeKey = pathToItemKey(location.pathname);
  const breadcrumbRoutes = getBreadcrumbRoutes(location.pathname);

  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Sider
        style={{
          backgroundColor: SIDEBAR_BG,
          borderRight: `1px solid ${SIDEBAR_BORDER}`,
        }}
      >
        <div
          className="app-sidebar"
          style={{ height: "100%", display: "flex", flexDirection: "column" }}
        >
          {/* Logo area */}
          <div
            style={{
              padding: collapsed ? "16px 12px" : "16px 20px",
              display: "flex",
              alignItems: "center",
              gap: 10,
              borderBottom: `1px solid ${SIDEBAR_BORDER}`,
            }}
          >
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: "var(--semi-color-primary)",
                color: "#fff",
                display: "grid",
                placeItems: "center",
                fontWeight: 700,
                fontSize: 14,
                flexShrink: 0,
              }}
            >
              飞
            </div>
            {!collapsed && (
              <Text
                style={{
                  color: SIDEBAR_TEXT,
                  fontWeight: 600,
                  fontSize: 15,
                  whiteSpace: "nowrap",
                }}
              >
                OKR 工作台
              </Text>
            )}
          </div>

          {/* Navigation */}
          <Nav
            style={{
              flex: 1,
              backgroundColor: "transparent",
              color: SIDEBAR_TEXT,
            }}
            isCollapsed={collapsed}
            onCollapseChange={(c) => setCollapsed(c)}
            selectedKeys={[activeKey]}
            items={navConfig
              .filter((n) => n.roles.includes(role))
              .map((n) => ({
                itemKey: n.itemKey,
                text: n.label,
                icon: (
                  <n.icon
                    style={{
                      color: activeKey === n.itemKey ? SIDEBAR_TEXT : SIDEBAR_TEXT_SECONDARY,
                    }}
                  />
                ),
              }))}
            onSelect={(data) => {
              const item = navConfig.find((n) => n.itemKey === data.itemKey);
              if (item) {
                navigate({ to: item.to });
              }
            }}
            footer={{
              collapseButton: true,
            }}
          />

          {/* Sidebar footer */}
          {!collapsed && (
            <div
              style={{
                padding: "10px 16px",
                borderTop: `1px solid ${SIDEBAR_BORDER}`,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <IconSetting size="small" style={{ color: SIDEBAR_TEXT_SECONDARY }} />
              <Text size="small" style={{ color: SIDEBAR_TEXT_SECONDARY, fontSize: 11 }}>
                v0.1 · 演示数据
              </Text>
            </div>
          )}
        </div>
      </Sider>

      <Layout>
        <Header
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            borderBottom: "1px solid var(--semi-color-border)",
            padding: "0 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: 56,
            position: "sticky",
            top: 0,
            zIndex: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Breadcrumb routes={breadcrumbRoutes} style={{ margin: 0 }} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Input
              prefix={<IconSearch />}
              placeholder="搜索任务、项目、OKR…"
              style={{ width: 260 }}
              showClear
              size="small"
            />
            <Tooltip content="通知">
              <Button
                theme="borderless"
                icon={<IconBell size="large" />}
                style={{ color: "var(--semi-color-text-2)" }}
                size="small"
              />
            </Tooltip>
            <Tooltip content="帮助">
              <Button
                theme="borderless"
                icon={<IconHelpCircle size="large" />}
                style={{ color: "var(--semi-color-text-2)" }}
                size="small"
              />
            </Tooltip>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                paddingLeft: 12,
                borderLeft: "1px solid var(--semi-color-border)",
              }}
            >
              <Tag size="small" color="blue" style={{ margin: 0 }}>
                演示
              </Tag>
              <Select
                value={currentUserId}
                onChange={(val) => setCurrentUserId(val as string)}
                style={{ width: 180 }}
                size="small"
                prefix={<IconUser size="small" />}
                optionList={members.map((m) => ({
                  value: m.id,
                  label: (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Avatar size="extra-extra-small" color="blue">
                        {m.avatar}
                      </Avatar>
                      <span>{m.name}</span>
                      <Text type="tertiary" size="small">
                        · {roleLabel(m.role)}
                      </Text>
                    </div>
                  ),
                }))}
              />
              <Avatar size="small" color="blue">
                {me.avatar}
              </Avatar>
            </div>
          </div>
        </Header>

        <Content
          style={{
            flex: 1,
            minWidth: 0,
            backgroundColor: "var(--semi-color-bg-0)",
          }}
        >
          {children}
        </Content>
      </Layout>
    </Layout>
  );
}

function roleLabel(r: string) {
  return r === "Admin" ? "管理员" : r === "ProjectOwner" ? "项目负责人" : "任务负责人";
}
