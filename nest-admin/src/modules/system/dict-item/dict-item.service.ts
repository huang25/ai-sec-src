import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Like, Repository } from 'typeorm'

import { paginate } from '~/helper/paginate'
import { Pagination } from '~/helper/paginate/pagination'
import { DictItemEntity } from '~/modules/system/dict-item/dict-item.entity'

import { DictItemDto, DictItemQueryDto } from './dict-item.dto'

@Injectable()
export class DictItemService {
  constructor(
    @InjectRepository(DictItemEntity)
    private dictItemRepository: Repository<DictItemEntity>,
  ) {}

  /**
   * 罗列所有配置
   */
  async page({
    page,
    pageSize,
    label,
    value,
    typeId,
    code,
  }: DictItemQueryDto): Promise<Pagination<DictItemEntity>> {
    const trimmedCode = code?.trim()
    if (typeId === undefined && !trimmedCode)
      throw new BadRequestException('typeId 或 code 至少提供一个')

    // orderBy 只接受字符串形式的字段名：传对象会拼出未加引号的 ORDER BY orderNo，
    // PostgreSQL 会归一化成 orderno，而实际列名是驼峰的 "orderNo"，于是报列不存在
    const queryBuilder = this.dictItemRepository.createQueryBuilder('dict_item').orderBy('dict_item.orderNo', 'ASC').where({
      ...(label && { label: Like(`%${label}%`) }),
      ...(value && { value: Like(`%${value}%`) }),
      ...(typeId !== undefined && { type: { id: typeId } }),
    })

    // code 不是关联主键，TypeORM 无法从对象条件推导 join，必须显式关联后再过滤
    if (trimmedCode)
      queryBuilder.innerJoin('dict_item.type', 'dict_type').andWhere('dict_type.code = :code', { code: trimmedCode })

    return paginate(queryBuilder, { page, pageSize })
  }

  /**
   * 按字典类型编码查询字典项（通用接口，供下拉/标签渲染等复用）。
   * 返回该类型下全部字典项（含未启用，调用方按需过滤 status），按 orderNo 升序。
   */
  async listByCode(typeCode: string): Promise<DictItemEntity[]> {
    return this.dictItemRepository.find({
      where: { type: { code: typeCode } },
      order: { orderNo: 'ASC' },
    })
  }

  /**
   * 获取参数总数
   */
  async countConfigList(): Promise<number> {
    return this.dictItemRepository.count()
  }

  /**
   * 新增
   */
  async create(dto: DictItemDto): Promise<void> {
    const { typeId, ...rest } = dto
    await this.dictItemRepository.insert({
      ...rest,
      type: {
        id: typeId,
      },
    })
  }

  /**
   * 更新
   */
  async update(id: number, dto: Partial<DictItemDto>): Promise<void> {
    const { typeId, ...rest } = dto
    await this.dictItemRepository.update(id, {
      ...rest,
      type: {
        id: typeId,
      },
    })
  }

  /**
   * 删除
   */
  async delete(id: number): Promise<void> {
    await this.dictItemRepository.delete(id)
  }

  /**
   * 查询单个
   */
  async findOne(id: number): Promise<DictItemEntity> {
    return this.dictItemRepository.findOneBy({ id })
  }
}
