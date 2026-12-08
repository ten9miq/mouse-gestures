import React from "react"

import { sendToBackground } from "@plasmohq/messaging"

import { SyncConfig } from "~config/config"
import type { SyncConfigInterface } from "~config/config-interface"
import { Trajectory, type Point } from "~core/trajectory"
import { Group } from "~enum/command"
import {
  IframeForwardsTop,
  type MouseDownData,
  type MouseMoveData,
  type MouseUpData
} from "~enum/message"
import { notifyIframes } from "~utils/common"

type DragGestureConfigured = Record<
  Group.DragText | Group.DragUrl | Group.DragImage,
  boolean
>

interface Trail {
  points: Point[]
  nextSegment: number
  left: number
  top: number
  right: number
  bottom: number
}

type CanvasRegion = [x: number, y: number, width: number, height: number]

interface Params {
  canvas: HTMLCanvasElement | null
  upCallback: (t: Event) => void
  setting: boolean
  os: string
  setTooltipVisible?: React.Dispatch<React.SetStateAction<boolean>>
  setTooltipText?: React.Dispatch<React.SetStateAction<string>>
  canShowTooltip?: () => boolean
  isIframe?: boolean
  config: SyncConfigInterface
  dragGestureConfigured?: DragGestureConfigured
  eventRefReset?: () => void
}

export type DragData = {
  content: string
  file?: File
  title?: string
}

let lastRightClickTime: number = 0
let lastGestureEndTime: number = 0
let allowNextContextMenu: boolean = false
const RIGHT_CLICK_DOUBLE_MS = 600

export class Event {
  private readonly canvas: HTMLCanvasElement | null
  public readonly upCallback: (t: Event) => void
  public config: SyncConfigInterface
  public dragGestureConfigured?: DragGestureConfigured
  public setting: boolean
  public left: number
  public top: number
  private blockMenu: boolean = false
  private readonly os: string // operating system

  private dpr: number = window.devicePixelRatio || 1
  private canvasCtx: CanvasRenderingContext2D | null = null
  private offscreenCtx: OffscreenCanvasRenderingContext2D | null = null
  private trail: Trail | null = null
  private drawnRegion: CanvasRegion | null = null
  private rafId: number | null = null
  private lastMatchTime: number = 0
  private realtimeMatchPending = false
  private readonly canShowTooltip: () => boolean

  public setTooltipVisible?: React.Dispatch<React.SetStateAction<boolean>>
  public setTooltipText?: React.Dispatch<React.SetStateAction<string>>
  public readonly isIframe: boolean = false
  public eventRefReset?: () => void

  public group: Group = Group.Gesture
  public dragData: DragData
  // Null identifies an iframe gesture without a local input ID.
  public iframeGestureId?: string | null

  public isMouseDownInCurrentIframe: boolean = false

  constructor({
    canvas,
    upCallback,
    setting,
    os,
    setTooltipVisible,
    setTooltipText,
    canShowTooltip,
    isIframe = false,
    config,
    dragGestureConfigured,
    eventRefReset = () => {}
  }: Params) {
    this.config = { ...SyncConfig.default, ...config }
    this.dragGestureConfigured = dragGestureConfigured
    this.canvas = canvas
    this.upCallback = upCallback
    this.setting = setting
    this.os = os

    this.setTooltipVisible = setTooltipVisible
    this.setTooltipText = setTooltipText
    this.canShowTooltip = canShowTooltip ?? (() => this.config.showTooltip)

    this.isIframe = isIframe
    this.isMouseDownInCurrentIframe = isIframe
    this.eventRefReset = eventRefReset

    this.mouseMove = this.mouseMove.bind(this)
    this.mouseUp = this.mouseUp.bind(this)
    this.contextmenu = this.contextmenu.bind(this)
  }

  public static isGestureStart(e: Pick<MouseEvent, "type" | "button">) {
    return (
      e.type === "dragstart" ||
      ((e.type === "mousedown" || e.type === "pointerdown") && e.button === 2)
    )
  }

  public mouseDown(e: MouseEvent | DragEvent, forwards: boolean = true) {
    if (!Event.isGestureStart(e)) return false
    if (this.shouldBypassGestureForContextMenu(e)) {
      Trajectory.clear()
      return false
    }
    if (this.setting) {
      const rect = (e.target as HTMLElement).getBoundingClientRect()
      this.left = rect.left
      this.top = rect.top
    } else {
      this.left = 0
      this.top = 0
    }
    if (e.type === "mousedown" || e.type === "pointerdown") {
      this.capturePointerIfPossible(e)

      window.addEventListener("mousemove", this.mouseMove, { capture: true })
      window.addEventListener("mouseup", this.mouseUp, { capture: true })
    }

    if (e.type === "dragstart") {
      const dragEvent = e as DragEvent
      const dataTransfer = dragEvent.dataTransfer
      if (dataTransfer || this.group === Group.Gesture) {
        const types = dataTransfer?.types ?? []
        if (types.includes("Files")) {
          this.group = Group.DragImage
        } else if (types.includes("text/uri-list")) {
          this.group = Group.DragUrl
        } else {
          this.group = Group.DragText
        }
      }
      // Receiving iframes track relayed drags without the original DataTransfer.
      const followsParent = this.isIframe && !forwards
      if (
        !this.setting &&
        !followsParent &&
        this.dragGestureConfigured?.[this.group] === false
      ) {
        this.setTooltipVisible?.(false)
        this.setTooltipText?.("")
        return false
      }
      if (dataTransfer && this.group === Group.DragImage) {
        this.dragData = {
          content: (dragEvent.target as HTMLImageElement).currentSrc,
          file: dataTransfer.files[0]
        }
      } else if (dataTransfer && this.group === Group.DragUrl) {
        const url = dataTransfer.getData("text/uri-list")
        const path = dragEvent.composedPath?.() ?? []
        const anchorFromPath = path.find(
          (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement
        )
        const anchorFromTarget = (
          dragEvent.target as HTMLElement | null
        )?.closest("a")
        const anchor = anchorFromPath ?? anchorFromTarget
        const titleText = anchor?.textContent?.trim()
        const ariaLabel = anchor?.getAttribute("aria-label")?.trim()
        const titleAttr = anchor?.getAttribute("title")?.trim()
        const linkTitle = titleText || ariaLabel || titleAttr || url
        this.dragData = {
          content: url,
          title: linkTitle
        }
      } else if (dataTransfer) {
        this.dragData = {
          content: dataTransfer.getData("text/plain")
        }
      }
      window.addEventListener("dragover", this.mouseMove, { capture: true })
      window.addEventListener("dragend", this.mouseUp, { capture: true })
    }

    document.addEventListener("contextmenu", this.contextmenu, {
      capture: true
    })
    notifyIframes(IframeForwardsTop.MouseDown, e)
    if (this.isIframe && forwards) {
      this.forwardsTop(IframeForwardsTop.MouseDown, e)
    }
    return true
  }

  public mouseMove(e: MouseEvent | DragEvent, forwards: boolean = true) {
    if (!this.config) return
    if (e.clientX === 0 && e.clientY === 0) return
    if (this.group === Group.Gesture && !this.isSecondaryButtonPressed(e)) {
      return
    }

    const points = Trajectory.trajectory
    const previousPoint = points[points.length - 1]
    Trajectory.addPoint({ x: e.clientX, y: e.clientY })

    if (this.isIframe) {
      if (forwards) {
        this.forwardsTop(IframeForwardsTop.MouseMove, e)
      }
      return
    }

    if (points.length <= 10) {
      notifyIframes(IframeForwardsTop.MouseMove, e)
    }

    // Native dragover events can repeat the same position while the pointer is idle.
    const pointChanged =
      previousPoint?.x !== e.clientX || previousPoint?.y !== e.clientY
    if (
      (this.setting || this.config.showTrajectory) &&
      points.length >= 3 &&
      (points.length === 3 || pointChanged) &&
      this.rafId === null
    ) {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null
        this.draw()
      })
    }
    this.matchRealtime(pointChanged)
  }

  public mouseUp(e: MouseEvent | DragEvent, forwards: boolean = true) {
    if (!this.setting) {
      setTimeout(() => {
        this.setTooltipVisible(false)
        this.setTooltipText("")
      }, 500)
    }

    if (this.group !== Group.Gesture) {
      Trajectory.delPoint()
    }
    const blockMenu = Trajectory.trajectory.length > 5
    if (blockMenu) {
      lastGestureEndTime = Date.now()
    }
    this.blockRightClickMenu(e, blockMenu)
    this.blockMenu = blockMenu
    // Cancel the gesture by left-clicking
    if (e.type === "mouseup" && !this.isSecondaryButtonEvent(e)) {
      this.setTooltipVisible?.(false)
      Trajectory.clear()
    }

    this.removeTrackingListeners()
    this.stopDrawing()

    if (!this.isIframe) {
      this.upCallback(this)
    }
    Trajectory.clear()

    // When the right mouse button is released outside the iframe, the `contextmenu` event inside the iframe is not triggered, so event cleanup must be delayed.
    setTimeout(() => {
      this.contextmenu(e)
    }, 10)

    this.eventRefReset()
    if (this.isIframe) {
      if (forwards) {
        this.forwardsTop(IframeForwardsTop.MouseUp, e)
      }
      return
    }

    notifyIframes(IframeForwardsTop.MouseUp, e)
  }

  private blockRightClickMenu(e: MouseEvent | DragEvent, blockMenu: boolean) {
    if (this.os == "mac" || this.os == "linux") {
      if (blockMenu) {
        // Gesture just completed: always suppress native menu.
        e.preventDefault()
        e.stopPropagation()
        allowNextContextMenu = false
        lastRightClickTime = 0
        return
      }
      if (allowNextContextMenu) {
        allowNextContextMenu = false
        return
      }
      // Default behavior on macOS/Linux: block context menu unless explicitly allowed.
      e.preventDefault()
      e.stopPropagation()
    } else {
      if (blockMenu) {
        // Block right-click menu
        e.preventDefault()
        e.stopPropagation()
      }
    }
  }

  private isSecondaryButtonEvent(e: MouseEvent | DragEvent): boolean {
    return e.button === 2
  }

  private isSecondaryButtonPressed(e: MouseEvent | DragEvent): boolean {
    if (typeof e.buttons === "number") {
      return (e.buttons & 2) === 2
    }
    return this.isSecondaryButtonEvent(e)
  }

  private shouldBypassGestureForContextMenu(e: MouseEvent | DragEvent): boolean {
    if (this.os !== "mac" && this.os !== "linux") return false
    if (e.type !== "mousedown" && e.type !== "pointerdown") return false
    if (!this.isSecondaryButtonEvent(e)) return false

    const now = Date.now()
    // Right after a completed gesture, this click must not open menu directly.
    if (now - lastGestureEndTime < RIGHT_CLICK_DOUBLE_MS) {
      allowNextContextMenu = false
      lastRightClickTime = now
      return false
    }

    // Double right-click opens one context menu.
    if (now - lastRightClickTime < RIGHT_CLICK_DOUBLE_MS) {
      allowNextContextMenu = true
      lastRightClickTime = 0
      return true
    }

    allowNextContextMenu = false
    lastRightClickTime = now
    return false
  }

  private removeTrackingListeners() {
    window.removeEventListener("mousemove", this.mouseMove, { capture: true })
    window.removeEventListener("mouseup", this.mouseUp, { capture: true })
    window.removeEventListener("dragover", this.mouseMove, { capture: true })
    window.removeEventListener("dragend", this.mouseUp, { capture: true })
  }

  private dispose() {
    this.removeTrackingListeners()
    this.stopDrawing()
    document.removeEventListener("contextmenu", this.contextmenu, {
      capture: true
    })
  }

  private capturePointerIfPossible(e: MouseEvent | DragEvent) {
    if (e.type !== "pointerdown") return
    const pointerEvent = e as unknown as PointerEvent
    if (typeof pointerEvent.pointerId !== "number") return

    const target = e.target as Element | null
    if (!target || !("setPointerCapture" in target)) return

    try {
      ;(target as Element).setPointerCapture(pointerEvent.pointerId)
    } catch {
      // Ignore failures from detached/non-capturable targets.
    }
  }

  public contextmenu(e: MouseEvent) {
    this.blockRightClickMenu(
      e,
      this.blockMenu || Trajectory.trajectory.length > 5
    )
    if (!e.defaultPrevented) {
      this.dispose()
      this.eventRefReset?.()
      Trajectory.clear()
    }
    this.blockMenu = false
    document.removeEventListener("contextmenu", this.contextmenu, {
      capture: true
    })
  }

  private initCanvasDPI() {
    const canvas = this.canvas
    if (!canvas) return
    const canvasCtx = canvas.getContext("2d")
    if (!canvasCtx) return
    const width = canvas.clientWidth || document.documentElement.clientWidth
    const height = canvas.clientHeight || document.documentElement.clientHeight
    canvas.width = width * this.dpr
    canvas.height = height * this.dpr

    this.canvasCtx = canvasCtx
    this.offscreenCtx = new OffscreenCanvas(
      canvas.width,
      canvas.height
    ).getContext("2d")
    this.offscreenCtx?.scale(this.dpr, this.dpr)
  }

  private draw() {
    const points = Trajectory.trajectory
    if (points.length < 3) return
    if (!this.canvasCtx) this.initCanvasDPI()
    const ctx = this.offscreenCtx
    const mainCtx = this.canvasCtx
    if (!ctx || !mainCtx) return

    if (
      !this.trail ||
      this.trail.points !== points ||
      this.trail.nextSegment >= points.length
    ) {
      const startX = points[0].x - this.left
      const startY = points[0].y - this.top
      ctx.beginPath()
      ctx.moveTo(startX, startY)
      this.trail = {
        points,
        nextSegment: 1,
        left: startX,
        top: startY,
        right: startX,
        bottom: startY
      }
    }

    const trail = this.trail
    // A segment is complete once its following point defines the midpoint.
    for (let i = trail.nextSegment; i < points.length - 1; i++) {
      const x = points[i].x - this.left
      const y = points[i].y - this.top
      const xc = (points[i].x + points[i + 1].x) / 2 - this.left
      const yc = (points[i].y + points[i + 1].y) / 2 - this.top
      ctx.quadraticCurveTo(x, y, xc, yc)
      trail.left = Math.min(trail.left, x, xc)
      trail.top = Math.min(trail.top, y, yc)
      trail.right = Math.max(trail.right, x, xc)
      trail.bottom = Math.max(trail.bottom, y, yc)
    }
    trail.nextSegment = points.length - 1

    if (this.drawnRegion) {
      const [x, y, width, height] = this.drawnRegion
      ctx.clearRect(
        x / this.dpr,
        y / this.dpr,
        width / this.dpr,
        height / this.dpr
      )
      mainCtx.clearRect(...this.drawnRegion)
      this.drawnRegion = null
    }

    ctx.strokeStyle = this.config.strokeStyle
    ctx.lineWidth = this.config.lineWidth
    ctx.lineCap = "round"
    ctx.lineJoin = "round"

    // The control points bound each quadratic. Allow for the round stroke and
    // antialiasing, then clip the copy to actual bitmap pixels.
    const padding = (ctx.lineWidth * this.dpr) / 2 + 2
    const left = Math.max(0, Math.floor(trail.left * this.dpr - padding))
    const top = Math.max(0, Math.floor(trail.top * this.dpr - padding))
    const right = Math.min(
      ctx.canvas.width,
      Math.ceil(trail.right * this.dpr + padding)
    )
    const bottom = Math.min(
      ctx.canvas.height,
      Math.ceil(trail.bottom * this.dpr + padding)
    )
    if (right <= left || bottom <= top) return

    // Stroke once over the cleared buffer so translucent strokes and joins
    // behave the same where the path crosses itself.
    ctx.stroke()
    this.drawnRegion = [left, top, right - left, bottom - top]
    mainCtx.drawImage(ctx.canvas, ...this.drawnRegion, ...this.drawnRegion)
  }

  private stopDrawing() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    if (this.canvasCtx && this.drawnRegion) {
      this.canvasCtx.clearRect(...this.drawnRegion)
    }
    this.trail = null
    this.drawnRegion = null
    this.canvasCtx = null
    this.offscreenCtx = null
  }

  private matchRealtime(pointChanged: boolean) {
    if (this.setting) return
    const canShowTooltip = this.canShowTooltip()
    // Keep one update pending while throttled or hidden.
    this.realtimeMatchPending ||=
      !canShowTooltip || this.group === Group.Gesture || pointChanged
    if (!canShowTooltip || !this.realtimeMatchPending) return

    const now = performance.now()
    if (now - this.lastMatchTime < 50) return
    this.lastMatchTime = now

    const points = Trajectory.trajectory
    if (points.length < 2) return
    const trajectory = Trajectory.simplifyTrajectory(points)
    this.realtimeMatchPending = false

    sendToBackground({
      name: "matching",
      body: {
        trajectory,
        group: this.group
      }
    }).then((res) => {
      if (!this.canShowTooltip()) return
      this.setTooltipVisible(Boolean(res.message))
      this.setTooltipText(res.message)
    })
  }

  private forwardsTop(type: IframeForwardsTop, e: MouseEvent | DragEvent) {
    if (!this.isIframe) return

    const event = {
      type: e.type,
      button: e.button,
      buttons: e.buttons,
      clientX: e.clientX,
      clientY: e.clientY
    } as MouseEvent | DragEvent

    switch (type) {
      case IframeForwardsTop.MouseDown:
        window.parent.postMessage({
          id: chrome.runtime.id,
          type,
          event,
          relayUp: true,
          group: this.group,
          dragData: this.dragData,
          iframeGestureId: this.iframeGestureId
        } as MouseDownData, "*")
        break
      case IframeForwardsTop.MouseMove:
        window.parent.postMessage({
          id: chrome.runtime.id,
          type,
          event,
          relayUp: true
        } as MouseMoveData, "*")
        break
      case IframeForwardsTop.MouseUp:
        window.parent.postMessage({
          id: chrome.runtime.id,
          type,
          event,
          relayUp: true
        } as MouseUpData, "*")
        break
    }
  }
}
