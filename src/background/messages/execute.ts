import type { PlasmoMessaging } from "@plasmohq/messaging"

import { getGestureMatchConfigCustomOptions, getLocalConfig } from "~background"
import { Command } from "~commands/command"
import type { CommandInterface } from "~commands/command-interface"
import type {
  GestureMatchConfigCustomOptions,
  LocalConfigInterface
} from "~config/config-interface"
import type { DragData } from "~core/event"
import type { Point } from "~core/trajectory"
import type { Group } from "~enum/command"
import { ExecuteFrameScroll, type ExecuteFrameScrollData } from "~enum/message"
import { matchGesture } from "~utils/common"

export type executeReq = {
  trajectory: Point[]
  group: Group
  dragData: DragData
  iframeGestureId?: string | null
}

export type executeRes = {
  command?: CommandInterface
}

const handler: PlasmoMessaging.MessageHandler<executeReq, executeRes> = async (
  req,
  res
) => {
  const config: LocalConfigInterface = await getLocalConfig()
  const options: GestureMatchConfigCustomOptions =
    await getGestureMatchConfigCustomOptions()
  const uniqueKey = matchGesture(
    req.body.trajectory,
    config[req.body.group],
    options
  )
  if (!uniqueKey) {
    return
  }
  const gesture = config[req.body.group].find((g) => g.uniqueKey === uniqueKey)
  const command = new Command(req.body.group).getCommands()[
    gesture.command.uniqueKey
  ]
  command.data = req.body.dragData
  Object.entries(gesture.command.config).forEach(([key, value]) => {
    command.config[key].value = value
  })
  const { iframeGestureId } = req.body
  if (command.useGestureFrame && iframeGestureId !== undefined) {
    const tabId = req.sender?.tab?.id
    if (iframeGestureId && req.sender?.frameId === 0 && tabId !== undefined) {
      const message: ExecuteFrameScrollData = {
        type: ExecuteFrameScroll,
        gestureId: iframeGestureId,
        command: { uniqueKey: command.uniqueKey, config: command.config }
      }
      // Only the frame that originated this gesture accepts its ID.
      await chrome.tabs.sendMessage(tabId, message).catch(() => {})
    }
    res.send({})
    return
  }
  if (command?.window) {
    res.send({
      command: command
    })
  } else {
    command.execute()
  }
}

export default handler
