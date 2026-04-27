import { createRouter, useRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { Button, Typography, Empty } from "@douyinfe/semi-ui";
import { IconAlertCircle } from "@douyinfe/semi-icons";

const { Title, Text } = Typography;

function DefaultErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();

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
        <Empty
          image={
            <IconAlertCircle style={{ color: "var(--semi-color-danger)" }} size="extra-large" />
          }
          description={
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <Title heading={4} style={{ margin: 0 }}>
                出了点问题
              </Title>
              <Text type="tertiary" size="small">
                发生了意外错误，请重试
              </Text>
              {import.meta.env.DEV && error.message && (
                <pre
                  style={{
                    marginTop: 8,
                    maxHeight: 160,
                    overflow: "auto",
                    padding: "8px 12px",
                    borderRadius: 6,
                    background: "var(--semi-color-fill-0)",
                    fontSize: 12,
                    textAlign: "left",
                    color: "var(--semi-color-danger)",
                    border: "1px solid var(--semi-color-border)",
                  }}
                >
                  {error.message}
                </pre>
              )}
            </div>
          }
        />
        <div style={{ marginTop: 16, display: "flex", justifyContent: "center", gap: 12 }}>
          <Button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            theme="solid"
            type="primary"
          >
            重试
          </Button>
          <a href="/">
            <Button theme="light">返回首页</Button>
          </a>
        </div>
      </div>
    </div>
  );
}

export const getRouter = () => {
  const router = createRouter({
    routeTree,
    context: {},
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: DefaultErrorComponent,
  });

  return router;
};
