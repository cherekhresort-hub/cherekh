import { describe, expect, it } from 'vitest'
import { allocateGuestsToRooms, rebalanceLinesToCapacity } from '../bookingParty'
import { createRoomLine, type RoomOption } from '../bookingHelpers'

const option = (value: string, includedGuests: number, capacity: number): RoomOption => ({
  value,
  label: value,
  typeSummary: '',
  capacity,
  includedGuests,
  maxExtraGuests: capacity - includedGuests,
  extraGuestPrice: 1000,
  price: 0,
  listPrice: 0,
  isConference: false,
})

describe('rebalanceLinesToCapacity', () => {
  it('moves overflow beyond room maximum into rooms with spare bed space', () => {
    const lines = [createRoomLine('103', 5, 0), createRoomLine('104', 2, 0), createRoomLine('105', 2, 0)]
    const result = rebalanceLinesToCapacity(lines, [
      option('103', 2, 4),
      option('104', 2, 4),
      option('105', 3, 4),
    ])
    expect(result.map((l) => [l.roomType, l.adults + l.children])).toEqual([
      ['103', 4],
      ['104', 2],
      ['105', 3],
    ])
  })

  it('prefers filling couple bed occupancy when absorbing overflow', () => {
    const lines = [createRoomLine('103', 5, 0), createRoomLine('105', 2, 0), createRoomLine('104', 1, 0)]
    const result = rebalanceLinesToCapacity(lines, [
      option('103', 2, 4),
      option('104', 2, 4),
      option('105', 3, 4),
    ])
    expect(result.map((l) => [l.roomType, l.adults + l.children])).toEqual([
      ['103', 4],
      ['105', 3],
      ['104', 1],
    ])
  })
})

const double = (id: string) => ({ id, includedGuests: 2, capacity: 4 })
const couple = (id: string) => ({ id, includedGuests: 3, capacity: 4 })

describe('allocateGuestsToRooms', () => {
  it('uses bed occupancy while rooms are left', () => {
    const rooms = [couple('105'), double('103'), double('104')]
    expect(allocateGuestsToRooms(3, 0, rooms)).toEqual([{ id: '105', guests: 3 }])
    expect(allocateGuestsToRooms(4, 0, rooms)).toEqual([
      { id: '105', guests: 3 },
      { id: '103', guests: 1 },
    ])
  })

  it('adds overflow guests with extra beds once every bed is full', () => {
    const rooms = [couple('105'), double('103'), couple('205')]
    expect(allocateGuestsToRooms(10, 0, rooms)).toEqual([
      { id: '105', guests: 4 },
      { id: '205', guests: 4 },
      { id: '103', guests: 2 },
    ])
  })

  it('fills couple rooms in list order when only some overflow', () => {
    const rooms = [double('103'), couple('105'), couple('205')]
    expect(allocateGuestsToRooms(8, 0, rooms)).toEqual([
      { id: '105', guests: 3 },
      { id: '205', guests: 3 },
      { id: '103', guests: 2 },
    ])
  })

  it('puts 3 guests in a single available couple room', () => {
    expect(allocateGuestsToRooms(3, 0, [couple('206')])).toEqual([{ id: '206', guests: 3 }])
  })

  it('puts 4 guests in a couple room using one extra bed', () => {
    expect(allocateGuestsToRooms(4, 0, [couple('206')])).toEqual([{ id: '206', guests: 4 }])
  })

  it('returns nothing when the party exceeds every room maximum', () => {
    expect(allocateGuestsToRooms(9, 0, [couple('105'), double('103')])).toEqual([])
  })
})
