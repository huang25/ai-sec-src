import type { PipeTransform } from '@nestjs/common'
import type { ValidatorConstraintInterface } from 'class-validator'
import { BadRequestException } from '@nestjs/common'
import { ValidatorConstraint } from 'class-validator'

function isReferenceId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value)
    && (value.length < 19 || value <= '9223372036854775807')
}

@ValidatorConstraint({ name: 'referenceId' })
export class ReferenceIdConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return isReferenceId(value)
  }

  defaultMessage() {
    return '行列编号必须是有效的正整数编号字符串'
  }
}

export class ParseReferenceIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown) {
    if (!isReferenceId(value))
      throw new BadRequestException('行列编号必须是有效的正整数编号字符串')
    return value
  }
}
