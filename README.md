# ReadHead-FE — Intelligent Reading Assistant

Frontend client ecosystem for the **Intelligent Reading Assistant**, an AI-powered reading companion specified under ISO/IEC/IEEE 29148:2018 standards.

---

## Chia sẻ cho nhiều người dùng

Popup có công tắc bật/tắt toàn extension. Người mới nhập tên và địa chỉ backend để tạo hồ sơ; kết nối được nhớ qua lần mở lại Chrome. [Hướng dẫn backend dùng chung và onboarding](.docs/development/shared-backend-and-onboarding.md) nêu cách cài, khôi phục hồ sơ và giới hạn của chế độ không đăng nhập. Backend hiện chạy loopback, chưa tự public lên Internet.

## Hướng dẫn cài đặt và sử dụng

Đọc [hướng dẫn tiếng Việt đầy đủ](.docs/huong-dan-cai-dat-va-su-dung.md): chuẩn bị môi trường, cấu hình backend, tạo User ID, cài extension, BYOK, thao tác hằng ngày và xử lý lỗi.

## Cài thử extension cơ bản

Extension hiện có **Đọc / Thư viện / Quiz / Tiến độ**, tùy chỉnh font/bionic, ghi chú, feedback, cài đặt nâng cao và quản trị theo role. Dùng **User ID local, không access/refresh token**. Xem [phạm vi thực tế và giới hạn](.docs/development/implementation-status.md). Xem [Hướng dẫn build, chạy backend và Load unpacked](.docs/development/extension-quickstart.md). Build: `npm ci` → `npm run build` → nạp `dist-extension/` trong `chrome://extensions`. Backend phải bật `DEV_USER_ID_AUTH_ENABLED=true` ở môi trường development.

## Bắt đầu triển khai browser extension

Đọc [Contract backend cho extension](.docs/api/extension-backend-contract.md) trước khi scaffold hoặc viết API client. Tài liệu tiếng Việt đối chiếu backend `450a457` ngày 2026-12-05, có auth/BYOK/SSE, wire types, privacy, tab isolation, sync, lỗi và inventory 57 HTTP operations. Extension cơ bản đã được triển khai; Web Portal và các phần nâng cao vẫn nằm trong roadmap.

## 🚀 Overview

ReadHead-FE provides a seamless, grounded reading experience directly inside the browser:
1. **Chrome Browser Extension (Manifest V3)**:
   - **Chrome Side Panel**: Rich AI chat, Markdown & KaTeX math rendering, real-time SSE streaming, and grounded citation badges.
   - **In-Page Floating Action Menu (Shadow DOM)**: Instant Explain, Summarize, and Translate on text selection.
   - **Accessibility Re-rendering**: OpenDyslexic font injection, bionic reading fixation cues, line spacing adjustment.
   - **Comprehension Quizzes**: Dynamic multiple-choice quizzes to verify retention after reading.
   - **Local-First Proactive Assistance**: Non-intrusive prompt chips based on reading dwell time heuristics.
2. **Web Management Portal (SPA)**:
   - **User Dashboard**: Multi-device synced history, reading analytics, BYOK key vault, and data export.
   - **Admin Portal**: System health telemetry, provider distribution metrics, error tracking, and user account management.
   - **Static Help Center**: Onboarding guides, BYOK setup tutorials, and FAQs.

---

## 🛠 Tech Stack

- **Language**: TypeScript 5.0+ (Strict Mode)
- **Framework**: React 18+
- **Bundler**: Vite 5+ (with `@crxjs/vite-plugin` for Manifest V3)
- **Styling**: Tailwind CSS + Shadcn/ui (Radix UI primitives)
- **Icons**: Lucide React
- **State Management**: Zustand (Client UI State) + TanStack Query v5 (Server State)
- **AI Streaming**: Native SSE client reader (`fetch` + `ReadableStream`)
- **Storage**: `chrome.storage.local`, `chrome.storage.session`, `localStorage`

---

## 📚 Documentation Index

All technical, architectural, and operational documentation is maintained under [`.docs/`](./.docs/):

- **Project & Architecture**:
  - [Project Overview](./.docs/project-overview.md)
  - [System Context](./.docs/system-context.md)
  - [Architecture Overview](./.docs/architecture/overview.md)
  - [Component Architecture](./.docs/architecture/components.md)
  - [Architecture Decision Records (ADRs)](./.docs/architecture/decisions.md)
- **UI & UX Specifications**:
  - [Extension Surfaces (Sidepanel, Content Script, Popup, Options)](./.docs/ui/extension-surfaces.md)
  - [Web Dashboard & Admin Portal](./.docs/ui/web-dashboard.md)
  - [Design System & Accessibility](./.docs/ui/design-system.md)
- **Technical & API Contracts**:
  - [Technical Stack](./.docs/technical/tech-stack.md)
  - [Backend API Contract](./.docs/api/backend-contract.md)
  - [SSE Streaming Protocol](./.docs/api/sse-streaming.md)
  - [Authentication Flow](./.docs/technical/auth-flow.md)
  - [State Management](./.docs/technical/state-management.md)
  - [Coding Conventions](./.docs/technical/coding-conventions.md)
  - [Environment Variables](./.docs/technical/environment-variables.md)
- **Development & Tasks**:
  - [Hướng dẫn cài đặt và sử dụng (tiếng Việt)](.docs/huong-dan-cai-dat-va-su-dung.md)
  - [Setup Guide](./.docs/development/setup.md)
  - [Development Commands](./.docs/development/commands.md)
  - [Development Workflows](./.docs/development/workflows.md)
  - [Phased Tasks Roadmap](./.docs/development/tasks.md)
- **Knowledge Base**:
  - [Constraints & Boundaries](./.docs/knowledge/constraints.md)
  - [Glossary](./.docs/knowledge/glossary.md)
  - [Known Issues & Edge Cases](./.docs/knowledge/known-issues.md)
  - [Spec Gaps & Cross-Repo Observations](./.docs/knowledge/spec-gaps.md)

---

## 🤖 AI Agent Workflow

For automated coding agents (Antigravity, Cursor, Claude Code):
- Read [`AGENTS.md`](./AGENTS.md) before executing tasks.
- Adhere to the core rules in [`.agents/rules/`](./.agents/rules/).
- Follow standardized workflows in [`.agents/skills/`](./.agents/skills/).
