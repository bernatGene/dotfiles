import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// OpenCode 2.6 doesn't expose the live permission mode to TUI plugins.
function autoaccept() {
  if (process.argv.includes("--auto")) return true
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
  const dir = process.env.OPENCODE_CONFIG_DIR || join(configHome, "opencode")
  try {
    const inline = JSON.parse(process.env.OPENCODE_CLI_CONFIG_CONTENT || "{}")
    const config = inline.session?.permissions ? inline : JSON.parse(readFileSync(join(dir, "cli.json"), "utf8"))
    return config.session?.permissions === "autoaccept"
  } catch {
    return false
  }
}

export default {
  id: "local.notifications",
  setup({ data, attention, ui }) {
    const { session } = data
    const ended = new Set()
    const pending = new Set()

    function notify(id, message, name, title) {
      const current = session.get(id)
      void attention.notify({
        title: title ?? current?.title,
        message,
        notification: current?.parentID ? false : { when: "blurred" },
        sound: { name, when: "always" },
      })
    }

    function done({ data: { sessionID } }) {
      if (ended.has(sessionID)) return
      ended.add(sessionID)
      notify(sessionID, "Session done", session.get(sessionID)?.parentID ? "subagent_done" : "done")
    }

    const stops = [
      data.on("permission.asked", ({ data: request }) => {
        if (pending.has(request.id) || autoaccept()) return
        pending.add(request.id)
        notify(request.sessionID, "Permission needs input", "permission")
      }),
      data.on("permission.replied", ({ data }) => pending.delete(data.requestID)),
      data.on("form.created", ({ data: { form } }) => {
        if (pending.has(form.id)) return
        pending.add(form.id)
        notify(form.sessionID, "Input needs response", "question", form.title)
      }),
      data.on("form.replied", ({ data }) => pending.delete(data.id)),
      data.on("form.cancelled", ({ data }) => pending.delete(data.id)),
      data.on("session.execution.started", ({ data }) => ended.delete(data.sessionID)),
      data.on("session.execution.succeeded", (event) => {
        const id = event.data.sessionID
        const runningChild = child => session.get(child)?.parentID === id && session.status(child) === "running"
        if (!session.get(id)?.parentID && session.family(id).some(runningChild)) return
        done(event)
      }),
      data.on("session.execution.interrupted", done),
      data.on("session.execution.failed", ({ data: { sessionID, error } }) => {
        if (ended.has(sessionID)) return
        ended.add(sessionID)
        if (["provider.free-limit", "provider.go-limit", "provider.go-access"].includes(error.type)) return
        notify(sessionID, error.message, "error")
        ui.toast.show({ sessionID, title: "Session failed", message: error.message, variant: "error" })
      }),
    ]
    return () => stops.forEach(stop => stop())
  },
}
