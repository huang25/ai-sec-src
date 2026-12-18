import type { FastifyReply, FastifyRequest } from 'fastify'

import { BadRequestException, Body, Controller, Get, Post, Put, Query, Req, Res } from '@nestjs/common'
import {
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'

import { BusinessException } from '~/common/exceptions/biz.exception'
import { ErrorEnum } from '~/constants/error-code.constant'
import { NETDISK_UPLOAD_BATCH_MAX } from '~/constants/oss.constant'

import { AuthUser } from '~/modules/auth/decorators/auth-user.decorator'

import { definePermission, Perm } from '~/modules/auth/decorators/permission.decorator'
import { checkIsDemoMode } from '~/utils'

import { FolderTreeNode, SFileInfoDetail, SFileList, UploadResult } from './manage.class'
import {
  DeleteDto,
  DownloadBatchDto,
  FileInfoDto,
  FileOpDto,
  GetFileListDto,
  GetRecentFilesDto,
  MarkFileDto,
  MKDirDto,
  RenameDto,
  SaveFileContentDto,
} from './manage.dto'
import { NetDiskManageService } from './manage.service'

export const permissions = definePermission('netdisk:manage', {
  LIST: 'list',
  CREATE: 'create',
  /** 查看文件详情/文本内容：沿用「查看文件」权限点（sys_menu 中已有），避免使用未初始化过的 netdisk:manage:info */
  READ: 'read',
  UPDATE: 'update',
  DELETE: 'delete',
  MKDIR: 'mkdir',
  /** 沿用历史权限标识 netdisk:manage:token，语义已调整为「上传文件」 */
  UPLOAD: 'token',
  MARK: 'mark',
  DOWNLOAD: 'download',
  RENAME: 'rename',
  CUT: 'cut',
  COPY: 'copy',
} as const)

@ApiTags('NetDiskManage - 文件中心 / 团队文件模块')
@Controller('manage')
export class NetDiskManageController {
  constructor(private manageService: NetDiskManageService) {}

  @Get('list')
  @ApiOperation({ summary: '获取文件列表' })
  @ApiOkResponse({ type: SFileList })
  @Perm(permissions.LIST)
  async list(
    @Query() dto: GetFileListDto,
    @AuthUser() user: IAuthUser,
  ): Promise<SFileList> {
    return await this.manageService.getFileList(dto.path, dto.marker, dto.key, user)
  }

  @Get('recent')
  @ApiOperation({ summary: '获取最近上传的文件（模板中心选文件用）' })
  @ApiOkResponse({ type: SFileList })
  @Perm(permissions.LIST)
  async recent(
    @Query() dto: GetRecentFilesDto,
    @AuthUser() user: IAuthUser,
  ): Promise<SFileList> {
    return await this.manageService.getRecentFiles(dto, user)
  }

  // 新建文件夹沿用角色管理的按钮权限；目录级 ACL（canUpdate）仍在 createDir 内校验
  @Post('mkdir')
  @ApiOperation({ summary: '创建文件夹，支持多级' })
  @Perm(permissions.MKDIR)
  async mkdir(
    @Body() dto: MKDirDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    const result = await this.manageService.checkFileExist(
      `${dto.path}${dto.dirName}/`,
    )
    if (result)
      throw new BusinessException(ErrorEnum.OSS_FILE_OR_DIR_EXIST)

    await this.manageService.createDir(`${dto.path}${dto.dirName}`, user)
  }

  @Get('limit')
  @ApiOperation({ summary: '获取上传限制（单文件大小与单批数量）' })
  @Perm(permissions.LIST)
  async limit(): Promise<{ maxFileSize: number, maxBatchCount: number }> {
    return {
      maxFileSize: this.manageService.maxFileSize,
      maxBatchCount: NETDISK_UPLOAD_BATCH_MAX,
    }
  }

  @Get('folder-tree')
  @ApiOperation({ summary: '获取上传目标目录树（按当前用户可上传范围）' })
  @ApiOkResponse({ type: [FolderTreeNode] })
  @Perm(permissions.LIST)
  async folderTree(@AuthUser() user: IAuthUser): Promise<FolderTreeNode[]> {
    return this.manageService.getFolderTree(user)
  }

  @Get('content')
  @ApiOperation({ summary: '读取文本文件内容（在线预览/编辑）' })
  @Perm(permissions.READ)
  async content(
    @Query() dto: FileInfoDto,
    @AuthUser() user: IAuthUser,
  ): Promise<{ content: string, editable: boolean }> {
    return this.manageService.getFileContent(dto.name, dto.path, user)
  }

  @Put('content')
  @ApiOperation({ summary: '保存文本文件内容' })
  async saveContent(
    @Body() dto: SaveFileContentDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    checkIsDemoMode()
    await this.manageService.saveFileContent(dto.name, dto.path, dto.content, user)
  }

  @Post('upload')
  @ApiOperation({ summary: '上传文件到指定目录' })
  @ApiConsumes('multipart/form-data')
  @ApiOkResponse({ type: UploadResult })
  @Perm(permissions.UPLOAD)
  async upload(
    @Req() req: FastifyRequest,
    @AuthUser() user: IAuthUser,
    @Query('path') path = '',
    @Query('size') size?: string,
  ): Promise<UploadResult> {
    checkIsDemoMode()

    if (!req.isMultipart())
      throw new BadRequestException('Request is not multipart')

    const file = await req.file({
      limits: { fileSize: this.manageService.maxFileSize },
    })
    if (!file)
      throw new BadRequestException('Have not any file to upload')

    return await this.manageService.uploadFile(
      file,
      path.replace(/^\/+/, ''),
      user,
      size ? Number(size) : undefined,
    )
  }

  @Get('info')
  @ApiOperation({ summary: '获取文件详细信息' })
  @ApiOkResponse({ type: SFileInfoDetail })
  @Perm(permissions.READ)
  async info(
    @Query() dto: FileInfoDto,
    @AuthUser() user: IAuthUser,
  ): Promise<SFileInfoDetail> {
    return await this.manageService.getFileInfo(dto.name, dto.path, user)
  }

  @Post('mark')
  @ApiOperation({ summary: '添加文件备注' })
  @Perm(permissions.MARK)
  async mark(
    @Body() dto: MarkFileDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    await this.manageService.changeFileHeaders(dto.name, dto.path, {
      mark: dto.mark,
    }, user)
  }

  @Get('preview')
  @ApiOperation({ summary: '获取在线预览链接（只读，不记录下载）' })
  @ApiOkResponse({ type: String })
  @Perm(permissions.READ)
  async preview(
    @Query() dto: FileInfoDto,
    @AuthUser() user: IAuthUser,
  ): Promise<string> {
    return this.manageService.getPreviewLink(`${dto.path}${dto.name}`, user)
  }

  @Get('download')
  @ApiOperation({ summary: '获取下载链接，不支持下载文件夹' })
  @ApiOkResponse({ type: String })
  @Perm(permissions.DOWNLOAD)
  async download(
    @Query() dto: FileInfoDto,
    @AuthUser() user: IAuthUser,
  ): Promise<string> {
    return this.manageService.getDownloadLink(`${dto.path}${dto.name}`, user, {
      // 预览/缩略图也复用该接口取签名 URL，只有真正的下载才写审计
      preview: dto.preview === true,
    })
  }

  @Post('download-batch')
  @ApiOperation({ summary: '批量下载：多个文件打包为一个 ZIP' })
  @Perm(permissions.DOWNLOAD)
  async downloadBatch(
    @Body() dto: DownloadBatchDto,
    @AuthUser() user: IAuthUser,
    @Res() reply: FastifyReply,
  ) {
    const result = await this.manageService.createDownloadZip(dto.items, user)
    reply.header('Content-Type', 'application/zip')
    reply.header(
      'Content-Disposition',
      `attachment; filename="team-files-${new Date().toISOString().slice(0, 10)}.zip"; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
    )
    reply.header('X-Download-Count', String(result.count))
    if (result.failed)
      reply.header('X-Download-Failed', String(result.failed))
    return reply.send(result.stream)
  }

  @Post('rename')
  @ApiOperation({ summary: '重命名文件或文件夹' })
  async rename(
    @Body() dto: RenameDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    const result = await this.manageService.checkFileExist(
      `${dto.path}${dto.toName}${dto.type === 'dir' ? '/' : ''}`,
    )
    if (result)
      throw new BusinessException(ErrorEnum.OSS_FILE_OR_DIR_EXIST)

    if (dto.type === 'file')
      await this.manageService.renameFile(dto.path, dto.name, dto.toName, user)
    else
      await this.manageService.renameDir(dto.path, dto.name, dto.toName, user)
  }

  @Post('delete')
  @ApiOperation({ summary: '删除文件或文件夹' })
  async delete(
    @Body() dto: DeleteDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    await this.manageService.deleteMultiFileOrDir(dto.files, dto.path, user)
  }

  @Post('cut')
  @ApiOperation({ summary: '剪切文件或文件夹，支持批量' })
  async cut(
    @Body() dto: FileOpDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    if (dto.originPath === dto.toPath)
      throw new BusinessException(ErrorEnum.OSS_NO_OPERATION_REQUIRED)

    await this.manageService.moveMultiFileOrDir(
      dto.files,
      dto.originPath,
      dto.toPath,
      user,
    )
  }

  @Post('copy')
  @ApiOperation({ summary: '复制文件或文件夹，支持批量' })
  @Perm(permissions.COPY)
  async copy(
    @Body() dto: FileOpDto,
    @AuthUser() user: IAuthUser,
  ): Promise<void> {
    await this.manageService.copyMultiFileOrDir(
      dto.files,
      dto.originPath,
      dto.toPath,
      user,
    )
  }
}
