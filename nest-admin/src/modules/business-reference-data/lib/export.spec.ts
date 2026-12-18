import { csvCell, csvLine, exportFileName } from './export'

describe('exportFileName', () => {
  it('去掉路径非法字符并附日期', () => {
    const name = exportFileName('涂湘/天下 基础数据表', 'xlsx', new Date('2026-11-17T03:00:00Z'))
    expect(name).toBe('涂湘_天下_基础数据表-20261117.xlsx')
  })

  it('空名称回退为「基础数据表」', () => {
    const name = exportFileName('', 'csv', new Date('2026-11-17T03:00:00Z'))
    expect(name).toBe('基础数据表-20261117.csv')
  })

  it('超长名称截断到 40 字符以内', () => {
    const name = exportFileName('长'.repeat(100), 'csv', new Date('2026-11-17T03:00:00Z'))
    expect(name.startsWith('长'.repeat(40))).toBe(true)
    expect(name.endsWith('-20261117.csv')).toBe(true)
  })
})

describe('csvCell', () => {
  it('普通值原样输出', () => {
    expect(csvCell('阿莫西林')).toBe('阿莫西林')
    expect(csvCell('')).toBe('')
  })

  it('含逗号、引号、换行时加引号，内部引号双写', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('他说"好"')).toBe('"他说""好"""')
    expect(csvCell('第一行\n第二行')).toBe('"第一行\n第二行"')
  })
})

describe('csvLine', () => {
  it('按列拼接，空值补空字符串', () => {
    expect(csvLine(['技能一', 'a,b', null, undefined])).toBe('技能一,"a,b",,')
  })
})

it.each(['=1+1', '+1', '-1', '@SUM(A1)', '  =1', '\t=1', '\nhello'])('cSV 将公式型内容作为文本导出 %s', (value) => {
  expect(csvCell(value)).toContain('\'')
})
