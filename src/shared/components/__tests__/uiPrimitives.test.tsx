import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { AppProvider } from "@/shared/components/AppProvider";
import { useTheme } from "@/shared/theme/ThemeProvider";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/shared/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { Progress } from "@/shared/components/ui/progress";
import { Switch } from "@/shared/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/components/ui/tooltip";
import { toast, dismissAllToasts } from "@/shared/components/ui/use-toast";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { Box } from "lucide-react";

// Vitest (css: false) stubs CSS imports — read the real stylesheet sources from disk.
const stylesDir = path.resolve(process.cwd(), "src/shared/styles");
const tokensCss = readFileSync(path.join(stylesDir, "tokens.css"), "utf-8");
const shadowCss = readFileSync(path.join(stylesDir, "shadow-dom.css"), "utf-8");

afterEach(() => {
  cleanup();
  dismissAllToasts();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-contrast");
});

function renderWithProviders(ui: React.ReactElement) {
  return render(<AppProvider>{ui}</AppProvider>);
}

// ---------------------------------------------------------------------------
// 1. Smoke — every primitive mounts and unmounts in light AND dark tokens
// ---------------------------------------------------------------------------

const LIGHT_AND_DARK = ["light", "dark"] as const;

describe.each(LIGHT_AND_DARK)("ui primitives smoke (%s theme)", (theme) => {
  it("mounts and unmounts every primitive without crashing", async () => {
    window.localStorage.setItem("rh.theme", theme);

    const { unmount } = renderWithProviders(
      <div>
        <Button>ReadHead button</Button>
        <Badge variant="secondary">Gemini</Badge>
        <Switch aria-label="dwell tracking" />
        <Progress value={40} aria-label="progress" />
        <Skeleton data-testid="skeleton" />
        <EmptyState icon={Box} title="Nothing here yet" description="Save a highlight first." />
        <ErrorBanner title="Something broke" onDismiss={() => {}} />

        <Dialog>
          <DialogTrigger>Open dialog</DialogTrigger>
          <DialogContent>
            <DialogTitle>Confirm</DialogTitle>
            <DialogDescription>Proceed with this action?</DialogDescription>
          </DialogContent>
        </Dialog>

        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Explain</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tabs defaultValue="read">
          <TabsList>
            <TabsTrigger value="read">Read</TabsTrigger>
            <TabsTrigger value="quiz">Quiz</TabsTrigger>
          </TabsList>
          <TabsContent value="read">Reading pane</TabsContent>
          <TabsContent value="quiz">Quiz pane</TabsContent>
        </Tabs>

        <Tooltip delayDuration={0}>
          <TooltipTrigger>Hover me</TooltipTrigger>
          <TooltipContent>Tooltip text</TooltipContent>
        </Tooltip>
      </div>,
    );

    expect(screen.getByText("ReadHead button")).toBeTruthy();
    expect(screen.getByText("Gemini")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "dwell tracking" })).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByTestId("skeleton")).toBeTruthy();
    expect(screen.getByText("Nothing here yet")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Open dialog")).toBeTruthy();
    expect(screen.getByText("Open menu")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Read" })).toBeTruthy();
    expect(screen.getByText("Hover me")).toBeTruthy();

    unmount();
  });

  it("fires a toast through the global store and renders it in the viewport", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Button onClick={() => toast({ title: "Saved", variant: "success" })}>Save</Button>,
    );
    await user.click(screen.getByText("Save"));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// 2. Keyboard accessibility (Tab order, Enter/Space, Escape)
// ---------------------------------------------------------------------------

describe("keyboard accessibility", () => {
  it("moves Tab focus in DOM order across buttons", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <div>
        <Button>First</Button>
        <Button variant="ghost">Second</Button>
        <Button variant="outline">Third</Button>
      </div>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("First"));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("Second"));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("Third"));
  });

  it("activates Button with Enter", async () => {
    const user = userEvent.setup();
    let clicks = 0;
    renderWithProviders(<Button onClick={() => clicks++}>Act</Button>);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(clicks).toBe(1);
  });

  it("toggles Switch with Space", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Switch aria-label="privacy mode" />);
    const sw = screen.getByRole("switch", { name: "privacy mode" });
    await user.tab();
    expect(document.activeElement).toBe(sw);
    expect(sw.getAttribute("data-state")).toBe("unchecked");
    await user.keyboard(" ");
    expect(sw.getAttribute("data-state")).toBe("checked");
  });

  it("opens Dialog with Enter and dismisses with Escape", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent>
          <DialogTitle>Confirm</DialogTitle>
          <DialogDescription>Proceed?</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByText("Open dialog");
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens DropdownMenu with Enter and dismisses with Escape", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Explain</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    screen.getByText("Open menu").focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Explain")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Explain")).toBeNull();
  });

  it("moves Tabs selection with ArrowRight", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Tabs defaultValue="read">
        <TabsList>
          <TabsTrigger value="read">Read</TabsTrigger>
          <TabsTrigger value="quiz">Quiz</TabsTrigger>
        </TabsList>
        <TabsContent value="read">Reading pane</TabsContent>
        <TabsContent value="quiz">Quiz pane</TabsContent>
      </Tabs>,
    );
    screen.getByRole("tab", { name: "Read" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Quiz" }).getAttribute("data-state")).toBe("active");
  });
});

// ---------------------------------------------------------------------------
// 3. Theme toggle — instant CSS variable re-binding
// ---------------------------------------------------------------------------

describe("theme re-binding", () => {
  it("flips data-theme on <html> instantly and persists the choice", async () => {
    const user = userEvent.setup();
    function ThemeToggle() {
      const { toggleTheme } = useTheme();
      return <Button onClick={toggleTheme}>Toggle</Button>;
    }
    renderWithProviders(<ThemeToggle />);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    await user.click(screen.getByText("Toggle"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("rh.theme")).toBe("dark");
  });

  it("flips data-contrast for the high-contrast overlay", async () => {
    const user = userEvent.setup();
    function ContrastToggle() {
      const { toggleContrast } = useTheme();
      return <Button onClick={toggleContrast}>Contrast</Button>;
    }
    renderWithProviders(<ContrastToggle />);
    expect(document.documentElement.getAttribute("data-contrast")).toBe("normal");
    await user.click(screen.getByText("Contrast"));
    expect(document.documentElement.getAttribute("data-contrast")).toBe("high");
  });
});

// ---------------------------------------------------------------------------
// 4. Shadow DOM parity — tokens shared, closed root isolation, mount path
// ---------------------------------------------------------------------------

describe("shadow DOM parity", () => {
  it("tokens.css defines light, dark and high-contrast bindings for :root AND :host", () => {
    for (const selector of [
      ":root,",
      ":host {",
      ':root[data-theme="dark"],',
      ':host([data-theme="dark"])',
      ':root[data-contrast="high"],',
      ':host([data-contrast="high"])',
    ]) {
      expect(tokensCss).toContain(selector);
    }
    // Every Tailwind-mapped token must exist in the light block.
    for (const token of [
      "--rh-background",
      "--rh-foreground",
      "--rh-primary",
      "--rh-muted-foreground",
      "--rh-ring",
      "--rh-destructive",
      "--rh-success",
      "--rh-accent",
      "--rh-border",
      "--rh-radius",
    ]) {
      expect(tokensCss).toContain(token);
    }
  });

  it("shadow-dom.css isolates the closed root from host-page CSS", () => {
    expect(shadowCss).toContain("@import");
    expect(shadowCss.replace(/\s+/g, " ")).toMatch(/:host \{[^}]*all: initial;/);
    expect(shadowCss).toContain("@tailwind base");
    expect(shadowCss).toContain("@tailwind components");
    expect(shadowCss).toContain("@tailwind utilities");
  });

  it("renders shared components inside a CLOSED shadow root", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = tokensCss; // token variables, as the bundler would ship them
    shadowRoot.appendChild(style);

    let root: Root | null = createRoot(shadowRoot as unknown as Element);
    await act(async () => {
      root?.render(
        <div>
          <Button>Inside shadow</Button>
          <EmptyState icon={Box} title="Empty shadow list" />
        </div>,
      );
    });

    expect(shadowRoot.textContent).toContain("Inside shadow");
    expect(shadowRoot.textContent).toContain("Empty shadow list");
    // The closed root is truly unreachable from the ordinary DOM.
    expect((host as HTMLElement & { shadowRoot: ShadowRoot | null }).shadowRoot).toBeNull();

    await act(async () => {
      root?.unmount();
      root = null;
    });
    host.remove();
  });
});
