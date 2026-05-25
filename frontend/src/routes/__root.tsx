import { Outlet, createRootRoute, HeadContent, Scripts, Link } from "@tanstack/react-router";
import "prismjs";
import "prismjs/components/prism-jsx.js";
import "prismjs/components/prism-typescript.js";
import appCss from "../styles.css?url";
import { RoleProvider } from "@/lib/role-context";
import { Button, Typography } from "@douyinfe/semi-ui";
import { LocaleProvider } from "@douyinfe/semi-ui";
import zh_CN from "@douyinfe/semi-ui/lib/es/locale/source/zh_CN";
import { isFeishuEnv } from "@/lib/feishu";
import { useEffect } from "react";

const { Title } = Typography;

function NotFoundComponent() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 16px",
      }}
    >
      <div style={{ maxWidth: 400, textAlign: "center" }}>
        <Title heading={1} style={{ fontSize: 72, margin: 0 }}>
          404
        </Title>
        <Title heading={3} style={{ marginTop: 16 }}>
          页面未找到
        </Title>
        <div style={{ marginTop: 24 }}>
          <Link to="/">
            <Button theme="solid" type="primary">
              返回工作台
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "飞书 OKR 工作台 · 项目管理" },
      {
        name: "description",
        content:
          "基于飞书多维表格的企业 OKR 项目管理工作台，提供个人、项目负责人、管理员视图与机器人助理。",
      },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
    // Feishu web-meta: configure native nav bar colors
    // Format: light_mode_color,dark_mode_color
    // navBgColor uses theme blue (#1456F0) for light, dark (#1f2329) for dark
    // navFgColor: white (#FFFFFF) for light, white for dark
    metas: [
      { name: "navBgColor", content: "FF1456F0,FF1f2329" },
      { name: "navFgColor", content: "FFFFFFFF,FFFFFFFF" },
    ],
    scripts: [
      {
        src: "https://lf-scm-cn.feishucdn.com/lark/op/h5-js-sdk-1.5.44.js",
        defer: true,
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  return (
    <LocaleProvider locale={zh_CN}>
      <RoleProvider>
        <FeishuNavSetup />
        <Outlet />
      </RoleProvider>
    </LocaleProvider>
  );
}

function FeishuNavSetup() {
  useEffect(() => {
    if (!isFeishuEnv()) return;

    const tt = window.tt;

    // Configure right nav bar buttons
    if (tt.setNavigationBar) {
      tt.setNavigationBar({
        items: [{ type: "search", key: "search" }],
        success: () => {},
        fail: () => {},
      });
    }

    // Set nav bar color (dynamically adapts to light/dark mode)
    if (tt.setNavigationBarColor) {
      tt.setNavigationBarColor({
        frontColor: "#ffffff",
        backgroundColor: "#1456f0",
        success: () => {},
        fail: () => {},
      });
    }

    // Listen for right nav bar button clicks
    if (tt.onRightNavigationBarClick) {
      tt.onRightNavigationBarClick(() => {
        // Future: trigger search overlay
      });
    }
  }, []);

  return null;
}
