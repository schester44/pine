import {
  Outlet,
  useRouteContext,
  HeadContent,
  Scripts,
  createRootRoute,
} from "@tanstack/react-router";
import { Toaster } from "sonner";
import { DemoModeProvider } from "@/components/budget/demo-mode";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getDemoModeCookie, migrateDemoModeScript } from "@/lib/demo-mode";
import { title } from "@/lib/meta";
import { getThemeServerFn } from "@/lib/theme";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: async () => {
    const theme = await getThemeServerFn();

    return { theme, demoMode: getDemoModeCookie() };
  },
  component: RootComponent,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, minimum-scale=1",
      },
      { title: title() },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "stylesheet", href: appCss },
    ],
  }),
});

function RootComponent() {
  const { theme, demoMode } = useRouteContext({ from: "__root__" });
  return (
    <html lang="en" className={theme}>
      <head>
        {demoMode === undefined && <script dangerouslySetInnerHTML={{ __html: migrateDemoModeScript }} />}
        <HeadContent />
      </head>
      <body>
        <DemoModeProvider enabled={demoMode ?? false}>
          <TooltipProvider>
            <Outlet />
            <Toaster richColors theme={theme} />
          </TooltipProvider>
        </DemoModeProvider>
        <Scripts />
      </body>
    </html>
  );
}
