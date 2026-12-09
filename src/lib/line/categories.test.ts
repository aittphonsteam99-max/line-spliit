import { categoryLabelTh, guessCategoryId } from './categories'

describe('guessCategoryId', () => {
  it.each([
    ['ข้าวมันไก่', 'EXPENSE', 8],
    ['Grab กลับบ้าน', 'EXPENSE', 35],
    ['กาแฟ', 'EXPENSE', 7],
    ['7-11', 'EXPENSE', 9],
    ['ค่าน้ำมัน', 'EXPENSE', 31],
    ['ค่าน้ำ', 'EXPENSE', 42],
    ['ค่าไฟ', 'EXPENSE', 38],
    ['BTS', 'EXPENSE', 29],
    ['อะไรก็ได้', 'EXPENSE', 0],
    ['เงินเดือน', 'INCOME', 0],
    ['ข้าว', 'INCOME', 0],
  ] as const)('%s (%s) -> %i', (title, kind, id) => {
    expect(guessCategoryId(title, kind)).toBe(id)
  })
})

describe('categoryLabelTh', () => {
  it('labels Dining Out', () => {
    expect(categoryLabelTh(8)).toBe('กินข้าวนอกบ้าน')
  })
  it('has a label for every seeded id 0-43', () => {
    for (let i = 0; i <= 43; i++) {
      expect(categoryLabelTh(i)).toBeTruthy()
    }
  })
})
