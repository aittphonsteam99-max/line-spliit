import type { EntryKind } from './parse'

// Ordered: the first keyword contained in the title wins.
// (More specific keywords must come before keywords they contain,
// e.g. น้ำมัน before ค่าน้ำ.)
const KEYWORDS: Array<[number, string[]]> = [
  [8, ['ข้าว', 'อาหาร', 'ชาบู', 'หมูกระทะ']],
  [7, ['กาแฟ', 'ชา', 'ขนม']],
  [9, ['ตลาด', '7-11', 'เซเว่น', 'โลตัส', 'บิ๊กซี']],
  [10, ['เบียร์', 'เหล้า']],
  [35, ['grab', 'แท็กซี่', 'วิน']],
  [29, ['bts', 'mrt', 'รถไฟ', 'รถบัส']],
  [31, ['น้ำมัน']],
  [32, ['ที่พัก', 'โรงแรม', 'โฮสเทล']],
  [33, ['ที่จอด']],
  [34, ['ตั๋วเครื่องบิน', 'เครื่องบิน']],
  [18, ['ค่าห้อง', 'ค่าเช่า']],
  [38, ['ค่าไฟ']],
  [42, ['ค่าน้ำ']],
  [41, ['เน็ต', 'โทรศัพท์']],
  [25, ['ยา', 'หมอ', 'โรงพยาบาล']],
  [21, ['เสื้อ', 'รองเท้า']],
]

export function guessCategoryId(title: string, kind: EntryKind): number {
  if (kind === 'INCOME') return 0
  const t = title.toLowerCase()
  for (const [id, words] of KEYWORDS) {
    if (words.some((w) => t.includes(w))) return id
  }
  return 0
}

// Thai labels for Spliit's seeded categories (ids 0-43).
const LABELS_TH: string[] = [
  'ทั่วไป', // 0 General
  'การชำระเงิน', // 1 Payment
  'บันเทิง', // 2 Entertainment
  'เกม', // 3 Games
  'ภาพยนตร์', // 4 Movies
  'เพลง', // 5 Music
  'กีฬา', // 6 Sports
  'อาหารและเครื่องดื่ม', // 7 Food and Drink
  'กินข้าวนอกบ้าน', // 8 Dining Out
  'ของชำ', // 9 Groceries
  'เหล้าเบียร์', // 10 Liquor
  'บ้าน', // 11 Home
  'เครื่องใช้ไฟฟ้า', // 12 Electronics
  'เฟอร์นิเจอร์', // 13 Furniture
  'ของใช้ในบ้าน', // 14 Household Supplies
  'ซ่อมบำรุง', // 15 Maintenance
  'ผ่อนบ้าน', // 16 Mortgage
  'สัตว์เลี้ยง', // 17 Pets
  'ค่าเช่า', // 18 Rent
  'บริการ', // 19 Services
  'เลี้ยงเด็ก', // 20 Childcare
  'เสื้อผ้า', // 21 Clothing
  'การศึกษา', // 22 Education
  'ของขวัญ', // 23 Gifts
  'ประกัน', // 24 Insurance
  'ค่ารักษาพยาบาล', // 25 Medical Expenses
  'ภาษี', // 26 Taxes
  'การเดินทาง', // 27 Transportation
  'จักรยาน', // 28 Bicycle
  'รถเมล์/รถไฟ', // 29 Bus/Train
  'รถยนต์', // 30 Car
  'น้ำมัน', // 31 Gas/Fuel
  'ที่พัก', // 32 Hotel
  'ที่จอดรถ', // 33 Parking
  'เครื่องบิน', // 34 Plane
  'แท็กซี่', // 35 Taxi
  'สาธารณูปโภค', // 36 Utilities
  'ทำความสะอาด', // 37 Cleaning
  'ค่าไฟ', // 38 Electricity
  'ก๊าซ/ความร้อน', // 39 Heat/Gas
  'ขยะ', // 40 Trash
  'ทีวี/โทรศัพท์/เน็ต', // 41 TV/Phone/Internet
  'ค่าน้ำ', // 42 Water
  'บริจาค', // 43 Donation
]

export function categoryLabelTh(categoryId: number): string {
  return LABELS_TH[categoryId] ?? LABELS_TH[0]
}
