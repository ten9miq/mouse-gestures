import cssText from "data-text:./overlay.css"
import type {
  PlasmoCSConfig,
  PlasmoCSUIJSXContainer,
  PlasmoMountShadowHost,
  PlasmoRender
} from "plasmo"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"

import { sendToBackground } from "@plasmohq/messaging"
import { Storage } from "@plasmohq/storage"
import { useStorage } from "@plasmohq/storage/hook"

import { Command } from "~commands/command"
import { LocalConfig, SyncConfig } from "~config/config"
import { Event } from "~core/event"
import { Trajectory } from "~core/trajectory"
import { Group } from "~enum/command"
import {
  ExecuteFrameScroll,
  IframeForwardsTop,
  type ExecuteFrameScrollData,
  type MouseDownData,
  type MouseMoveData,
  type MouseUpData,
  type TopData
} from "~enum/message"
import { findFrameElementByWindow, notifyIframes } from "~utils/common"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  run_at: "document_start",
  all_frames: true,
  // @ts-ignore
  match_origin_as_fallback: true
}

export const getStyle = () => {
  const style = document.createElement("style")
  style.textContent = cssText
  return style
}

// Fixed overlays need no scroll or resize tracking from Plasmo's overlay wrapper.
export const render: PlasmoRender<PlasmoCSUIJSXContainer> = async ({
  anchor,
  createRootContainer
}) => {
  const root = createRoot(await createRootContainer(anchor))
  anchor.root = root
  root.render(
    <div
      id="plasmo-overlay-0"
      className="plasmo-csui-container"
      style={{ display: "flex", position: "absolute", top: 0, left: 0 }}>
      <GestureOverlay />
    </div>
  )
}

// The canvas is viewport-fixed. A Plasmo overlay anchor would measure the page
// on every subtree mutation and poll its visibility while gestures are idle.
export const mountShadowHost: PlasmoMountShadowHost = ({ shadowHost }) => {
  if (window === window.top && shadowHost instanceof HTMLElement) {
    shadowHost.style.visibility = "visible"
  }

  let root: HTMLElement | null = null
  const attach = () => {
    if (root !== document.documentElement) {
      root = document.documentElement
      observer.disconnect()
      observer.observe(document, { childList: true })
      if (root) observer.observe(root, { childList: true })
    }
    if (root && !shadowHost.isConnected) root.prepend(shadowHost)
  }

  const observer = new MutationObserver(attach)
  observer.observe(document, { childList: true })
  attach()
}

const localConfigStorage = new Storage({ area: "local" })
const localConfigStorageKey = {
  key: LocalConfig.key,
  instance: localConfigStorage
}
const getDragGestureConfigured = (localConfig: typeof LocalConfig.default) => ({
  [Group.DragText]: localConfig.drag_text.length > 0,
  [Group.DragUrl]: localConfig.drag_url.length > 0,
  [Group.DragImage]: localConfig.drag_image.length > 0
})

const GestureOverlay = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [tooltipVisible, setTooltipVisible] = useState(false)
  const [tooltipText, setTooltipText] = useState("")
  const [syncConfig] = useStorage(SyncConfig.key, SyncConfig.default)
  const showTooltip = syncConfig.showTooltip ?? SyncConfig.default.showTooltip
  const [localConfig] = useStorage(localConfigStorageKey, LocalConfig.default)
  const syncConfigRef = useRef(syncConfig)
  const dragGestureConfiguredRef = useRef(getDragGestureConfigured(localConfig))
  const eventRef = useRef<Event>(null)
  const iframeGestureIdRef = useRef<string>(null)

  useEffect(() => {
    syncConfigRef.current = syncConfig
  }, [syncConfig])

  useEffect(() => {
    if (!showTooltip) {
      setTooltipVisible(false)
      setTooltipText("")
    }
  }, [showTooltip])

  useEffect(() => {
    dragGestureConfiguredRef.current = getDragGestureConfigured(localConfig)
  }, [localConfig])

  let os: string
  const isIframe = window !== window.top
  const listenersRegistered = useRef(false)

  useEffect(() => {
    if (listenersRegistered.current) return
    listenersRegistered.current = true
    const supportsPointerEvents =
      typeof (globalThis as { PointerEvent?: unknown }).PointerEvent ===
      "function"

    if (supportsPointerEvents) {
      window.addEventListener("pointerdown", startDrawing, { capture: true })
    } else {
      window.addEventListener("mousedown", startDrawing, { capture: true })
    }
    window.addEventListener("dragstart", startDrawing, { capture: true })

    sendToBackground({
      name: "os",
      body: {}
    }).then((res) => {
      os = res.os
    })

    if (!isIframe) {
      window.addEventListener("message", iframeMessage)
    } else {
      window.addEventListener("message", topMessage)
      chrome.runtime.onMessage.addListener(executeFrameScroll)
    }

    return () => {
      if (supportsPointerEvents) {
        window.removeEventListener("pointerdown", startDrawing, {
          capture: true
        })
      } else {
        window.removeEventListener("mousedown", startDrawing, { capture: true })
      }
      window.removeEventListener("dragstart", startDrawing, { capture: true })
      if (isIframe) chrome.runtime.onMessage.removeListener(executeFrameScroll)
      listenersRegistered.current = false
    }
  }, [])

  const newEvent = (): Event => {
    const event = new Event({
      canvas: canvasRef.current,
      upCallback,
      setting: false,
      os,
      setTooltipVisible,
      setTooltipText,
      canShowTooltip: () =>
        eventRef.current === event &&
        (syncConfigRef.current.showTooltip ?? SyncConfig.default.showTooltip),
      isIframe,
      config: syncConfigRef.current,
      dragGestureConfigured: dragGestureConfiguredRef.current,
      eventRefReset: () => {
        if (eventRef.current === event) eventRef.current = null
      }
    })
    return event
  }

  const startDrawing = (e: MouseEvent | DragEvent) => {
    if (!Event.isGestureStart(e)) return
    const event = newEvent()
    if (isIframe && e.isTrusted && e.type !== "dragstart") {
      event.iframeGestureId = crypto
        .getRandomValues(new Uint32Array(4))
        .join("-")
    }
    if (event.mouseDown(e)) {
      eventRef.current = event
      iframeGestureIdRef.current = event.iframeGestureId ?? null
    }
  }

  const upCallback = (t: Event) => {
    const trajectory = Trajectory.simplifyTrajectory(Trajectory.trajectory)
    if (trajectory.length < 2) return

    sendToBackground({
      name: "execute",
      body: {
        trajectory: trajectory,
        group: t.group,
        dragData: t.dragData,
        iframeGestureId: t.iframeGestureId
      }
    })
      .then((res) => {
        if (!res?.command) return
        const command = new Command(t.group).getCommands()[
          res.command.uniqueKey
        ]
        command.config = res.command.config
        command.data = t.dragData
        command.execute()
      })
      .finally(() => {
        setTooltipVisible(false)
        setTooltipText("")
      })
  }

  const executeFrameScroll = (
    message: ExecuteFrameScrollData,
    sender: chrome.runtime.MessageSender
  ) => {
    if (
      sender.id !== chrome.runtime.id ||
      message?.type !== ExecuteFrameScroll ||
      !iframeGestureIdRef.current ||
      iframeGestureIdRef.current !== message.gestureId
    ) {
      return
    }
    const command = new Command(Group.Gesture).getCommands()[
      message.command?.uniqueKey
    ]
    if (!command?.useGestureFrame) return
    iframeGestureIdRef.current = null
    command.config = message.command.config
    command.execute()
  }

  const iframeMessage: (this: Window, ev: MessageEvent<any>) => any = (e) => {
    if (e.data.id !== chrome.runtime.id) return
    const data = normalizeUpMessage(e, e.data as TopData)
    switch (data.type) {
      case IframeForwardsTop.MouseDown: {
        const downData = data as MouseDownData
        const event = newEvent()
        const ev = new MouseEvent(downData.event.type, downData.event)
        event.group = downData.group
        event.dragData = downData.dragData
        event.iframeGestureId = downData.iframeGestureId ?? null
        if (event.mouseDown(ev)) eventRef.current = event
        break
      }
      case IframeForwardsTop.MouseMove: {
        const moveData = data as MouseMoveData
        eventRef.current?.mouseMove(
          new MouseEvent(moveData.event.type, moveData.event)
        )
        break
      }
      case IframeForwardsTop.MouseUp: {
        const upData = data as MouseUpData
        const ev = new MouseEvent(upData.event.type, upData.event)
        eventRef.current?.mouseUp(ev)
        notifyIframes(IframeForwardsTop.MouseUp, ev)
        break
      }
    }
  }

  const topMessage: (this: Window, ev: MessageEvent<any>) => any = (e) => {
    if (e.data.id !== chrome.runtime.id) return
    const data = normalizeUpMessage(e, e.data as TopData)
    if (data.relayUp) {
      window.parent.postMessage(data, "*")
      return
    }
    switch (data.type) {
      case IframeForwardsTop.MouseDown: {
        const ev = new MouseEvent(data.event.type, data.event)
        notifyIframes(IframeForwardsTop.MouseDown, ev)
        if (eventRef.current) break
        const event = newEvent()
        if (event.mouseDown(ev, false)) {
          event.isMouseDownInCurrentIframe = false
          eventRef.current = event
        }
        break
      }
      case IframeForwardsTop.MouseMove: {
        const ev = new MouseEvent(data.event.type, data.event)
        notifyIframes(IframeForwardsTop.MouseMove, ev)
        if (eventRef.current?.isMouseDownInCurrentIframe) break
        eventRef.current?.mouseMove(ev, false)
        break
      }
      case IframeForwardsTop.MouseUp: {
        const ev = new MouseEvent(data.event.type, data.event)
        notifyIframes(IframeForwardsTop.MouseUp, ev)
        eventRef.current?.mouseUp(ev, false)
        break
      }
    }
  }

  const normalizeUpMessage = (e: MessageEvent<any>, data: TopData): TopData => {
    // Only move events contribute coordinates to the trajectory.
    if (!data.relayUp || data.type !== IframeForwardsTop.MouseMove) return data

    const sourceWindow = e.source as Window | null
    if (!sourceWindow) return data

    const frame = findFrameElementByWindow(document, sourceWindow)
    if (!frame) return data

    const rect = frame.getBoundingClientRect()
    return {
      ...data,
      event: {
        ...data.event,
        clientX: data.event.clientX + rect.left,
        clientY: data.event.clientY + rect.top
      } as MouseEvent | DragEvent
    }
  }

  return (
    !isIframe && (
      <>
        <canvas ref={canvasRef} />
        {showTooltip && tooltipVisible && (
          <div
            style={syncConfig.tooltipStyle ?? SyncConfig.default.tooltipStyle}>
            {tooltipText}
          </div>
        )}
      </>
    )
  )
}

export default GestureOverlay
