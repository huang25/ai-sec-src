import { ApiProperty, PartialType } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator'

import { OperatorDto } from '~/common/dto/operator.dto'

enum MenuType {
  /** 菜单 */
  MENU = 0,
  /** 目录 */
  MENU_GROUP = 1,
  /** 权限 */
  PERMISSION = 2,
}

export class MenuDto extends OperatorDto {
  @ApiProperty({
    description: `
菜单类型:
- 0: 菜单
- 1: 目录
- 2: 权限   
    `,
    enum: MenuType,
  })
  @IsIn([0, 1, 2])
  type: MenuType

  @ApiProperty({ description: '父级菜单' })
  @IsOptional()
  parentId: number

  @ApiProperty({ description: '菜单或权限名称' })
  @IsString()
  @MinLength(2)
  name: string

  @ApiProperty({ description: '排序' })
  @IsInt()
  @Min(0)
  orderNo: number

  @ApiProperty({ description: '前端路由地址' })
  // @Matches(/^[/]$/)
  @ValidateIf(o => o.type !== MenuType.PERMISSION)
  path: string

  @ApiProperty({ description: '是否外链', default: false })
  @ValidateIf(o => o.type !== MenuType.PERMISSION)
  @IsBoolean()
  isExt: boolean

  @ApiProperty({ description: '外链打开方式', default: 1 })
  @ValidateIf((o: MenuDto) => o.isExt)
  @IsIn([1, 2])
  extOpenMode: number

  @ApiProperty({ description: '菜单是否显示', default: 1 })
  @ValidateIf((o: MenuDto) => o.type !== MenuType.PERMISSION)
  @IsIn([0, 1])
  show: number

  @ApiProperty({ description: '设置当前路由高亮的菜单项，一般用于详情页' })
  @ValidateIf((o: MenuDto) => o.type !== MenuType.PERMISSION && o.show === 0)
  @IsString()
  @IsOptional()
  activeMenu?: string

  @ApiProperty({ description: '是否开启页面缓存', default: 1 })
  @ValidateIf((o: MenuDto) => o.type === 1)
  @IsIn([0, 1])
  keepAlive: number

  @ApiProperty({ description: '状态', default: 1 })
  @IsIn([0, 1])
  status: number

  @ApiProperty({ description: '菜单图标' })
  @IsOptional()
  @ValidateIf((o: MenuDto) => o.type !== MenuType.PERMISSION)
  @IsString()
  icon?: string

  @ApiProperty({ description: '对应权限' })
  @ValidateIf((o: MenuDto) => o.type === MenuType.PERMISSION)
  @IsString()
  @IsOptional()
  permission: string

  @ApiProperty({ description: '菜单路由路径或外链' })
  @ValidateIf((o: MenuDto) => o.type !== MenuType.PERMISSION)
  @IsString()
  @IsOptional()
  component?: string
}

export class MenuUpdateDto extends PartialType(MenuDto) {}

/**
 * 菜单列表查询：全部为 LIKE 模糊匹配条件，不套用创建侧的写入规则。
 * 继承 MenuDto 会让 name 的「长度 ≥ 2」、type/orderNo 的枚举与范围校验生效，
 * 输一个字符或带非法筛选值就 422；查询侧只做类型校验，命中不到返回空列表即可。
 * type、orderNo 等创建侧字段不参与查询，未在此声明，会被白名单直接剥离而不是报错。
 */
export class MenuQueryDto {
  @ApiProperty({ description: '菜单或权限名称（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '名称必须是字符串' })
  name?: string

  @ApiProperty({ description: '前端路由地址（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '节点路由必须是字符串' })
  path?: string

  @ApiProperty({ description: '文件路径（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '文件路径必须是字符串' })
  component?: string

  @ApiProperty({ description: '权限标识（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '权限标识必须是字符串' })
  permission?: string

  @ApiProperty({ description: '状态', required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '状态必须是整数' })
  status?: number
}
