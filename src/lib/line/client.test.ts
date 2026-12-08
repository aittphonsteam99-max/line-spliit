import { createLineClient } from './client'

const mockClient = {
  replyMessage: jest.fn(),
  getProfile: jest.fn(),
  getGroupMemberProfile: jest.fn(),
  getRoomMemberProfile: jest.fn(),
}

jest.mock('@line/bot-sdk', () => ({
  messagingApi: { MessagingApiClient: jest.fn(() => mockClient) },
}))

const FALLBACK = 'ไม่ทราบชื่อ'

beforeEach(() => {
  Object.values(mockClient).forEach((f) => f.mockReset())
})

describe('createLineClient', () => {
  const client = createLineClient('token')

  it('replies with a single text message', async () => {
    mockClient.replyMessage.mockResolvedValue({})
    await client.replyText('rt', 'hi')
    expect(mockClient.replyMessage).toHaveBeenCalledWith({
      replyToken: 'rt',
      messages: [{ type: 'text', text: 'hi' }],
    })
  })

  it('propagates reply errors', async () => {
    mockClient.replyMessage.mockRejectedValue(new Error('x'))
    await expect(client.replyText('rt', 'hi')).rejects.toThrow('x')
  })

  it('uses getProfile for users', async () => {
    mockClient.getProfile.mockResolvedValue({ displayName: 'A' })
    expect(
      await client.getDisplayName({
        chatType: 'user',
        chatId: 'U1',
        userId: 'U1',
      }),
    ).toBe('A')
    expect(mockClient.getProfile).toHaveBeenCalledWith('U1')
  })

  it('uses getGroupMemberProfile for groups', async () => {
    mockClient.getGroupMemberProfile.mockResolvedValue({ displayName: 'B' })
    expect(
      await client.getDisplayName({
        chatType: 'group',
        chatId: 'G1',
        userId: 'U1',
      }),
    ).toBe('B')
    expect(mockClient.getGroupMemberProfile).toHaveBeenCalledWith('G1', 'U1')
  })

  it('uses getRoomMemberProfile for rooms', async () => {
    mockClient.getRoomMemberProfile.mockResolvedValue({ displayName: 'C' })
    expect(
      await client.getDisplayName({
        chatType: 'room',
        chatId: 'R1',
        userId: 'U1',
      }),
    ).toBe('C')
    expect(mockClient.getRoomMemberProfile).toHaveBeenCalledWith('R1', 'U1')
  })

  it('falls back on error', async () => {
    mockClient.getGroupMemberProfile.mockRejectedValue(new Error('403'))
    expect(
      await client.getDisplayName({
        chatType: 'group',
        chatId: 'G1',
        userId: 'U1',
      }),
    ).toBe(FALLBACK)
  })

  it('falls back without a userId', async () => {
    expect(
      await client.getDisplayName({ chatType: 'group', chatId: 'G1' }),
    ).toBe(FALLBACK)
    expect(mockClient.getGroupMemberProfile).not.toHaveBeenCalled()
  })
})
