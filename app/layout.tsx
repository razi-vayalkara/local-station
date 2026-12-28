import { connection } from "next/server"
import packageMetadata from "@/package.json"
import { SettingsRuntime } from "@/components/settings/settings-panel"
import type { Metadata } from "next"
import { Geist_Mono, Inter } from "next/font/google"

import "./globals.css"
import { ToastProvider } from "@/components/ui/toast"
import { AppShell } from "@/components/app-shell/app-shell"
import { QueryProvider } from "@/components/providers/query-provider"
import { ThemeProvider } from "@/components/theme-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export const metadata: Metadata = {
  applicationName: "Local Station",
  title: { default: "Local Station", template: "%s | Local Station" },
  description: "A workspace for local development projects.",
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  await connection()
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        "font-sans",
        inter.variable
      )}
    >
      <body>
        <ThemeProvider>
          <QueryProvider>
            <ToastProvider>
              <TooltipProvider>
                <SettingsRuntime
                  value={{
                    applicationVersion: packageMetadata.version,
                    launcherManaged:
                      process.env.DEVSTATION_LAUNCHER_MODE === "1",
                  }}
                >
                  <AppShell>{children}</AppShell>
                </SettingsRuntime>
              </TooltipProvider>
            </ToastProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
