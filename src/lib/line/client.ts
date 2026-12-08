import { messagingApi } from '@line/bot-sdk'
import type { LineClientLike } from './handler'
import type { Source } from './store'

const UNKNOWN_NAME = 'ไม่ทราบชื่อ'

export function createLineClient(accessToken: string): LineClientLike {
  const api = new messagingApi.MessagingApiClient({
    channelAccessToken: accessToken,
  })
  return {
    async replyText(replyToken, text) {
      await api.replyMessage({
        replyToken,
        messages: [{ type: 'text', text }],
      })
    },
    async getDisplayName(src: Source) {
      if (!src.userId) return UNKNOWN_NAME
      try {
        const profile =
          src.chatType === 'group'
            ? await api.getGroupMemberProfile(src.chatId, src.userId)
            : src.chatType === 'room'
              ? await api.getRoomMemberProfile(src.chatId, src.userId)
              : await api.getProfile(src.userId)
        return profile.displayName || UNKNOWN_NAME
      } catch {
        return UNKNOWN_NAME
      }
    },
  }
}
