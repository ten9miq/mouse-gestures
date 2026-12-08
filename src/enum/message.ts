import type { CommandInterface } from "~commands/command-interface"
import type { DragData } from "~core/event"
import type { Group } from "~enum/command"

export enum IframeForwardsTop {
  MouseDown = "mouseDown",
  MouseMove = "mouseMove",
  MouseUp = "mouseUp"
}

export type MouseDownData = {
  id: string
  type: string
  event: MouseEvent | DragEvent
  group: Group
  dragData: DragData
  iframeGestureId?: string
  relayUp?: boolean
}

export type MouseMoveData = {
  id: string
  type: string
  event: MouseEvent | DragEvent
  relayUp?: boolean
}

export type MouseUpData = {
  id: string
  type: string
  event: MouseEvent | DragEvent
  relayUp?: boolean
}

export type TopData = {
  id: string
  type: string
  event: MouseEvent | DragEvent
  relayUp?: boolean
}

export const ExecuteFrameScroll = "executeFrameScroll"

export type ExecuteFrameScrollData = {
  type: typeof ExecuteFrameScroll
  gestureId: string
  command: Pick<CommandInterface, "uniqueKey" | "config">
}
