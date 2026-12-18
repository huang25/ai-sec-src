declare namespace API {
  type AccessTokenEntity = {
    id: string;
    value: string;
    expired_at: string;
    created_at: string;
    refreshToken: RefreshTokenEntity;
    user: UserEntity;
  };

  type AccountInfo = {
    /** 用户名 */
    username: string;
    /** 昵称 */
    nickname: string;
    /** 邮箱 */
    email: string;
    /** 手机号 */
    phone: string;
    /** 备注 */
    remark: string;
    /** 头像 */
    avatar: string;
  };

  type AccountMenus = {
    meta: MenuMeta;
    id: number;
    path: string;
    name: string;
    component: string;
  };

  type AccountUpdateDto = {
    /** 用户昵称 */
    nickname: string;
    /** 用户邮箱 */
    email: string;
    /** 用户QQ */
    qq: string;
    /** 用户手机号 */
    phone: string;
    /** 用户头像 */
    avatar: string;
    /** 用户备注 */
    remark: string;
  };

  type CaptchaCaptchaByImgParams = {
    /** 验证码宽度 */
    width?: number;
    /** 验证码宽度 */
    height?: number;
  };

  type CaptchaLogEntity = {
    /** 用户ID */
    userId: number;
    /** 账号 */
    account: string;
    /** 验证码 */
    code: string;
    /** 验证码提供方 */
    provider: Record<string, any>;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type CommonEntity = {
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type CoreLoad = {
    /** 当前CPU资源消耗 */
    rawLoad: number;
    /** 当前空闲CPU资源 */
    rawLoadIdle: number;
  };

  type Cpu = {
    /** 制造商 */
    manufacturer: string;
    /** 品牌 */
    brand: string;
    /** 物理核心数 */
    physicalCores: number;
    /** 型号 */
    model: string;
    /** 速度 in GHz */
    speed: number;
    /** CPU资源消耗 原始滴答 */
    rawCurrentLoad: number;
    /** 空闲CPU资源 原始滴答 */
    rawCurrentLoadIdle: number;
    /** cpu资源消耗 */
    coresLoad: CoreLoad[];
  };

  type DeleteDto = {
    /** 需要操作的文件或文件夹 */
    files: FileOpItem[];
    /** 所在目录 */
    path: string;
  };

  type DeptDeleteParams = {
    id: number;
  };

  type DeptDto = {
    /** 部门名称 */
    name: string;
    /** 父级部门id */
    parentId: number;
    /** 排序编号 */
    orderNo?: number;
  };

  type DeptEntity = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    /** 部门名称 */
    name: string;
    /** 排序 */
    orderNo: number;
    children: DeptEntity[];
    parent?: DeptEntity;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type DeptInfoParams = {
    id: number;
  };

  type DeptListParams = {
    /** 部门名称 */
    name?: string;
  };

  type DeptUpdateParams = {
    id: number;
  };

  type DictItemDeleteParams = {
    id: number;
  };

  type DictItemDto = {
    /** 创建者 */
    creator?: string;
    /** 更新者 */
    updater?: string;
    /** 字典项键名 */
    label?: string;
    /** 字典项值 */
    value?: string;
    /** 状态 */
    status?: number;
    /** 备注 */
    remark?: string;
    /** 字典类型 ID */
    typeId: number;
    id?: number;
    createdAt?: string;
    updatedAt?: string;
    type?: DictTypeEntity;
    orderNo?: number;
  };

  type DictItemEntity = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    /** 字典项键名 */
    label: string;
    /** 字典项值 */
    value: string;
    /**  状态 */
    status: number;
    /** 备注 */
    remark: string;
    type: DictTypeEntity;
    orderNo: number;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type DictItemInfoParams = {
    id: number;
  };

  type DictItemListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 字典类型 ID */
    typeId: number;
    /** 字典项键名 */
    label?: string;
    /** 字典项值 */
    value?: string;
    _t?: number;
  };

  type DictItemUpdateParams = {
    id: number;
  };

  type DictTypeDeleteParams = {
    id: number;
  };

  type DictTypeDto = {
    /** 创建者 */
    creator?: string;
    /** 更新者 */
    updater?: string;
    /** 字典类型名称 */
    name?: string;
    /** 字典类型code */
    code?: string;
    /** 状态 */
    status?: number;
    /** 备注 */
    remark?: string;
    id?: number;
    createdAt?: string;
    updatedAt?: string;
  };

  type DictTypeEntity = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    /** 字典名称 */
    name: string;
    /** 字典编码 */
    code: string;
    /**  状态 */
    status: number;
    /** 备注 */
    remark: string;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type DictTypeInfoParams = {
    id: number;
  };

  type DictTypeListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 字典类型名称 */
    name: string;
    /** 字典类型code */
    code: string;
    _t?: number;
  };

  type DictTypeUpdateParams = {
    id: number;
  };

  type Disk = {
    /** 磁盘空间大小 (bytes) */
    size: number;
    /** 已使用磁盘空间 (bytes) */
    used: number;
    /** 可用磁盘空间 (bytes) */
    available: number;
  };

  type EmailSendDto = {
    /** 收件人邮箱 */
    to: string;
    /** 标题 */
    subject: string;
    /** 正文 */
    content: string;
  };

  type FileOpDto = {
    /** 需要操作的文件或文件夹 */
    files: FileOpItem[];
    /** 操作前的目录 */
    originPath: string;
    /** 操作后的目录 */
    toPath: string;
  };

  type FileOpItem = {
    /** 文件类型 */
    type: 'file' | 'dir';
    /** 文件名称 */
    name: string;
  };

  type FileUploadDto = {
    /** 文件 */
    file: Record<string, any>;
  };

  type FlowInfo = {
    /** 当月的X号 */
    times: number[];
    /** 对应天数的耗费流量 */
    datas: number[];
  };

  type ImageCaptcha = {
    /** base64格式的svg图片 */
    img: string;
    /** 验证码对应的唯一ID */
    id: string;
    /** 当前是否开启登录图形验证码 */
    enabled: boolean;
  };

  type KickDto = {
    /** tokenId */
    tokenId: string;
  };

  type LogCaptchaListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 用户名 */
    username: string;
    /** 验证码 */
    code?: string;
    /** 发送时间 */
    time?: string[];
    _t?: number;
  };

  type LoginDto = {
    /** 手机号/邮箱 */
    username: string;
    /** 密码 */
    password: string;
    /** 验证码标识 */
    captchaId?: string;
    /** 用户输入的验证码 */
    verifyCode?: string;
  };

  type LoginLogInfo = {
    /** 日志编号 */
    id: number;
    /** 登录ip */
    ip: string;
    /** 登录地址 */
    address: string;
    /** 系统 */
    os: string;
    /** 浏览器 */
    browser: string;
    /** 登录用户名 */
    username: string;
    /** 登录时间 */
    time: string;
  };

  type LoginToken = {
    /** JWT身份Token */
    token: string;
  };

  type LogLoginLogPageParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 用户名 */
    username: string;
    /** 登录IP */
    ip?: string;
    /** 登录地点 */
    address?: string;
    /** 登录时间 */
    time?: string[];
    _t?: number;
  };

  type LogTaskListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 用户名 */
    username: string;
    /** 登录IP */
    ip?: string;
    /** 登录时间 */
    time?: string[];
    _t?: number;
  };

  type MarkFileDto = {
    /** 文件名 */
    name: string;
    /** 文件所在路径 */
    path: string;
    /** 备注信息 */
    mark: string;
  };

  type Memory = {
    /** total memory in bytes */
    total: number;
    /** 可用内存 */
    available: number;
  };

  type MenuDeleteParams = {
    id: number;
  };

  type MenuDto = {
    /** 菜单类型 */
    type: 0 | 1 | 2;
    /** 父级菜单 */
    parentId: number;
    /** 菜单或权限名称 */
    name: string;
    /** 排序 */
    orderNo: number;
    /** 前端路由地址 */
    path: string;
    /** 是否外链 */
    isExt: boolean;
    /** 外链打开方式 */
    extOpenMode: 1 | 2;
    /** 菜单是否显示 */
    show: 0 | 1;
    /** 设置当前路由高亮的菜单项，一般用于详情页 */
    activeMenu?: string;
    /** 是否开启页面缓存 */
    keepAlive: 0 | 1;
    /** 状态 */
    status: 0 | 1;
    /** 菜单图标 */
    icon?: string;
    /** 对应权限 */
    permission: string;
    /** 菜单路由路径或外链 */
    component?: string;
  };

  type MenuInfoParams = {
    id: number;
  };

  type MenuItemInfo = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    children: MenuItemInfo[];
    parentId: number;
    name: string;
    path: string;
    permission: string;
    type: number;
    icon: string;
    orderNo: number;
    component: string;
    isExt: boolean;
    extOpenMode: number;
    keepAlive: number;
    show: number;
    activeMenu: string;
    status: number;
    roles: RoleEntity[];
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type MenuListParams = {
    /** 菜单类型 */
    type?: 0 | 1 | 2;
    /** 父级菜单 */
    parentId?: number;
    /** 菜单或权限名称 */
    name?: string;
    /** 排序 */
    orderNo?: number;
    /** 前端路由地址 */
    path?: string;
    /** 是否外链 */
    isExt?: boolean;
    /** 外链打开方式 */
    extOpenMode?: 1 | 2;
    /** 菜单是否显示 */
    show?: 0 | 1;
    /** 设置当前路由高亮的菜单项，一般用于详情页 */
    activeMenu?: string;
    /** 是否开启页面缓存 */
    keepAlive?: 0 | 1;
    /** 状态 */
    status?: 0 | 1;
    /** 菜单图标 */
    icon?: string;
    /** 对应权限 */
    permission?: string;
    /** 菜单路由路径或外链 */
    component?: string;
  };

  type MenuMeta = {
    /** 创建者 */
    creator?: string;
    /** 更新者 */
    updater?: string;
    title: string;
    permission?: string;
    type?: number;
    icon?: string;
    orderNo?: number;
    component?: string;
    isExt?: boolean;
    extOpenMode?: number;
    keepAlive?: number;
    show?: number;
    activeMenu?: string;
    status?: number;
  };

  type MenuUpdateDto = {
    /** 菜单类型 */
    type?: 0 | 1 | 2;
    /** 父级菜单 */
    parentId?: number;
    /** 菜单或权限名称 */
    name?: string;
    /** 排序 */
    orderNo?: number;
    /** 前端路由地址 */
    path?: string;
    /** 是否外链 */
    isExt?: boolean;
    /** 外链打开方式 */
    extOpenMode?: 1 | 2;
    /** 菜单是否显示 */
    show?: 0 | 1;
    /** 设置当前路由高亮的菜单项，一般用于详情页 */
    activeMenu?: string;
    /** 是否开启页面缓存 */
    keepAlive?: 0 | 1;
    /** 状态 */
    status?: 0 | 1;
    /** 菜单图标 */
    icon?: string;
    /** 对应权限 */
    permission?: string;
    /** 菜单路由路径或外链 */
    component?: string;
  };

  type MenuUpdateParams = {
    id: number;
  };

  type MKDirDto = {
    /** 文件夹名称 */
    dirName: string;
    /** 所属路径 */
    path: string;
  };

  type NetDiskManagePreviewParams = {
    /** 文件名 */
    name: string;
    /** 文件所在路径 */
    path: string;
  };

  type NetDiskManageDownloadParams = {
    /** 文件名 */
    name: string;
    /** 文件所在路径 */
    path: string;
    /** 仅预览：不记录下载次数与下载审计 */
    preview?: boolean;
  };

  type NetDiskManageInfoParams = {
    /** 文件名 */
    name: string;
    /** 文件所在路径 */
    path: string;
  };

  type NetDiskManageListParams = {
    /** 分页标识 */
    marker: string;
    /** 当前路径 */
    path: string;
    /** 搜索关键字 */
    key?: string;
  };

  type NetDiskManageUploadParams = {
    /** 上传目录 */
    path?: string;
    /** 文件大小（byte），仅用于后端选择上传策略 */
    size?: number;
  };

  type ViewBehaviorInfo = {
    /** 今日浏览次数 */
    viewCount: number;
    /** 今日浏览用户数 */
    viewUsers: number;
    /** 今日上传次数 */
    uploadCount: number;
    /** 今日下载次数 */
    downloadCount: number;
  };

  type ViewTrendItem = {
    /** 日期 YYYY-MM-DD */
    date: string;
    /** 浏览次数 */
    count: number;
  };

  type ViewTrendResult = {
    /** 按天浏览趋势 */
    items: ViewTrendItem[];
  };

  type FileRankingItem = {
    /** 文件名 */
    name: string;
    /** 浏览次数 */
    count: number;
  };

  type MemberStatItem = {
    /** 成员 */
    operatorName: string;
    /** 上传次数 */
    upload: number;
    /** 下载次数 */
    download: number;
    /** 浏览次数 */
    view: number;
    /** 操作总数 */
    total: number;
  };

  type MemberStatResult = {
    /** 列表 */
    items: MemberStatItem[];
    /** 总数 */
    total: number;
    /** 页码 */
    page: number;
    /** 每页数量 */
    pageSize: number;
  };

  type TypeStatItem = {
    /** 文件类型（扩展名） */
    type: string;
    /** 文件数量 */
    count: number;
    /** 占用空间（byte） */
    size: string;
  };

  type TypeStatResult = {
    /** 列表 */
    items: TypeStatItem[];
    /** 总数 */
    total: number;
    /** 页码 */
    page: number;
    /** 每页数量 */
    pageSize: number;
  };

  type StatQueryParams = {
    /** 页码 */
    page?: number;
    /** 每页数量 */
    pageSize?: number;
    /** 搜索关键字 */
    keyword?: string;
    /** 起始日期 YYYY-MM-DD */
    start?: string;
    /** 结束日期 YYYY-MM-DD */
    end?: string;
  };

  type FolderTreeNode = {
    /** 目录名称 */
    title: string;
    /** 目录完整相对路径，根目录为空字符串 */
    value: string;
    /** 唯一键 */
    key: string;
    /** 当前用户是否可写入 */
    disabled?: boolean;
    /** 子目录 */
    children?: FolderTreeNode[];
  };

  type EffectivePermissionQueryDto = {
    /** 文件/目录相对路径列表 */
    paths: string[];
  };

  type EffectivePermissionItem = {
    /** 文件或目录相对路径 */
    path: string;
    /** 查看 */
    canRead: boolean;
    /** 编辑 */
    canUpdate: boolean;
    /** 删除 */
    canDelete: boolean;
    /** 移动 */
    canMove: boolean;
  };

  type ReviewListParams = {
    /** 审核状态，all 表示全部 */
    status?: 'pending' | 'approved' | 'rejected' | 'all';
    /** 页码 */
    page?: number;
    /** 每页数量 */
    pageSize?: number;
    /** 关键字（文件名 / 上传人） */
    keyword?: string;
    /** 上传起始日期 YYYY-MM-DD */
    start?: string;
    /** 上传结束日期 YYYY-MM-DD */
    end?: string;
  };

  type ReviewItem = {
    /** 审核记录ID */
    id: number;
    /** 文件名称 */
    name: string;
    /** 目标目录 */
    targetPath: string;
    /** 文件大小（byte） */
    size?: string;
    /** mime-type */
    mimeType?: string;
    /** 上传人用户ID */
    uploaderId: number;
    /** 上传人用户名 */
    uploaderName?: string;
    /** 上传人角色 */
    uploaderRole?: string;
    /** 审核人用户名 */
    reviewerName?: string;
    /** 审核状态 */
    status: 'pending' | 'approved' | 'rejected';
    /** 审核意见 */
    remark?: string;
    /** 提交时间 */
    createdAt: string;
    /** 审核时间 */
    reviewedAt?: string;
  };

  type ReviewListResult = {
    /** 列表 */
    items: ReviewItem[];
    /** 总数 */
    total: number;
    /** 页码 */
    page: number;
    /** 每页数量 */
    pageSize: number;
  };

  type ReviewApproveDto = {
    /** 审核记录ID */
    id: number;
  };

  type ReviewRejectDto = {
    /** 审核记录ID */
    id: number;
    /** 驳回理由 */
    remark?: string;
  };

  type NetDiskManageLimitResult = {
    /** 单文件大小上限（byte） */
    maxFileSize: number;
    /** 单批上传文件数量上限 */
    maxBatchCount: number;
  };

  type NetDiskManageContentResult = {
    /** 文本内容 */
    content: string;
    /** 是否支持在线编辑 */
    editable: boolean;
  };

  type SaveFileContentDto = {
    /** 文件名 */
    name: string;
    /** 文件所在路径 */
    path: string;
    /** 文件文本内容 */
    content: string;
  };

  type NetDiskPermissionGetParams = {
    /** 文件或目录相对路径，目录以 / 结尾 */
    path: string;
    /** 对象类型 */
    type: 'file' | 'dir';
  };

  type FilePermissionItem = {
    /** 角色ID */
    roleId: number;
    /** 查看 */
    canRead: boolean;
    /** 编辑 */
    canUpdate: boolean;
    /** 删除 */
    canDelete: boolean;
    /** 移动 */
    canMove: boolean;
  };

  type SaveFilePermissionDto = {
    /** 文件或目录相对路径 */
    path: string;
    /** 对象类型 */
    type: 'file' | 'dir';
    /** 角色权限列表 */
    items: FilePermissionItem[];
  };

  type BatchFilePermissionTarget = {
    /** 文件或目录相对路径 */
    path: string;
    /** 对象类型 */
    type: 'file' | 'dir';
    /** 角色权限列表 */
    items: FilePermissionItem[];
  };

  type BatchSaveFilePermissionDto = {
    /** 批量目标列表 */
    targets: BatchFilePermissionTarget[];
  };

  type FilePermissionTarget = {
    /** 文件或目录相对路径 */
    path: string;
    /** 对象类型 */
    type: 'file' | 'dir';
  };

  type BatchQueryFilePermissionDto = {
    /** 批量目标列表 */
    targets: FilePermissionTarget[];
  };

  type FilePermissionGroup = {
    /** 文件或目录相对路径 */
    path: string;
    /** 对象类型 */
    type: 'file' | 'dir';
    /** 角色权限列表 */
    items: FilePermissionItem[];
  };

  type OnlineUserInfo = {
    /** 登录ip */
    ip: string;
    /** 登录地址 */
    address: string;
    /** 系统 */
    os: string;
    /** 浏览器 */
    browser: string;
    /** 登录用户名 */
    username: string;
    /** 登录时间 */
    time: string;
    /** tokenId */
    tokenId: string;
    /** 部门名称 */
    deptName: string;
    /** 用户ID */
    uid: number;
    /** 是否为当前登录用户 */
    isCurrent: boolean;
    /** 不允许踢当前用户或超级管理员下线 */
    disable: boolean;
  };

  type OverviewSpaceInfo = {
    /** 当前使用容量 */
    spaceSize: number;
    /** 当前文件数量 */
    fileSize: number;
    /** 当天使用流量 */
    flowSize: number;
    /** 当天请求次数 */
    hitSize: number;
    /** 流量趋势，从当月1号开始计算 */
    flowTrend: FlowInfo;
    /** 容量趋势，从当月1号开始计算 */
    sizeTrend: SpaceInfo;
  };

  type Pagination = {};

  type ParamConfigDeleteParams = {
    id: number;
  };

  type ParamConfigDto = {
    /** 参数名称 */
    name: string;
    /** 参数键名 */
    key: string;
    /** 参数值 */
    value: string;
    /** 备注 */
    remark?: string;
  };

  type ParamConfigEntity = {
    /** 配置名 */
    name: string;
    /** 配置键名 */
    key: string;
    /** 配置值 */
    value: string;
    /** 配置描述 */
    remark: string;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type ParamConfigInfoParams = {
    id: number;
  };

  type ParamConfigListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 参数名称 */
    name: string;
    _t?: number;
  };

  type ParamConfigUpdateParams = {
    id: number;
  };

  type PasswordUpdateDto = {
    /** 旧密码 */
    oldPassword: string;
    /** 新密码 */
    newPassword: string;
  };

  type RefreshTokenEntity = {
    id: string;
    value: string;
    expired_at: string;
    created_at: string;
    accessToken: AccessTokenEntity;
  };

  type RegisterDto = {
    /** 账号 */
    username: string;
    /** 密码 */
    password: string;
    /** 语言 */
    lang: string;
  };

  type RenameDto = {
    /** 文件类型 */
    type: string;
    /** 更改的名称 */
    toName: string;
    /** 原来的名称 */
    name: string;
    /** 路径 */
    path: string;
  };

  type ResOp = {
    data: Record<string, any>;
    code: number;
    message: string;
  };

  type RoleDeleteParams = {
    id: number;
  };

  type RoleDto = {
    /** 角色名称 */
    name: string;
    /** 角色标识 */
    value: string;
    /** 角色备注 */
    remark?: string;
    /** 状态 */
    status: 0 | 1;
    /** 关联菜单、权限编号 */
    menuIds?: number[];
  };

  type RoleEntity = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    /** 角色名 */
    name: string;
    /** 角色标识 */
    value: string;
    /** 角色描述 */
    remark: string;
    /** 状态：1启用，0禁用 */
    status: number;
    /** 是否默认用户 */
    default: boolean;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type RoleInfo = {
    /** 创建者 */
    creator: string;
    /** 更新者 */
    updater: string;
    /** 角色名 */
    name: string;
    /** 角色标识 */
    value: string;
    /** 角色描述 */
    remark: string;
    /** 状态：1启用，0禁用 */
    status: number;
    /** 是否默认用户 */
    default: boolean;
    menuIds: number[];
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type RoleInfoParams = {
    id: number;
  };

  type RoleListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 角色名称 */
    name?: string;
    /** 角色值 */
    value?: string;
    /** 角色备注 */
    remark?: string;
    /** 状态 */
    status?: 0 | 1;
    /** 关联菜单、权限编号 */
    menuIds?: number[];
    _t?: number;
  };

  type RoleUpdateDto = {
    /** 角色名称 */
    name?: string;
    /** 角色标识 */
    value?: string;
    /** 角色备注 */
    remark?: string;
    /** 状态 */
    status?: 0 | 1;
    /** 关联菜单、权限编号 */
    menuIds?: number[];
  };

  type RoleUpdateParams = {
    id: number;
  };

  type Runtime = {
    /** 系统 */
    os: string;
    /** 服务器架构 */
    arch: string;
    /** Node版本 */
    nodeVersion: string;
    /** Npm版本 */
    npmVersion: string;
  };

  type SendEmailCodeDto = {
    /** 邮箱 */
    email: string;
  };

  type ServeStatInfo = {
    /** 运行环境 */
    runtime: Runtime;
    /** CPU信息 */
    cpu: Cpu;
    /** 磁盘信息 */
    disk: Disk;
    /** 内存信息 */
    memory: Memory;
  };

  type SFileInfo = {
    /** 文件id */
    id: string;
    /** 文件类型 */
    type: 'file' | 'dir';
    /** 文件名称 */
    name: string;
    /** 存入时间 */
    putTime: string;
    /** 文件大小, byte单位 */
    fsize: string;
    /** 文件的mime-type */
    mimeType: string;
    /** 所属目录 */
    belongTo: string;
    /** 上传人 */
    uploader?: string;
  };

  type SFileInfoDetail = {
    /** 文件大小，int64类型，单位为字节（Byte） */
    fsize: number;
    /** 文件HASH值 */
    hash: string;
    /** 文件MIME类型，string类型 */
    mimeType: string;
    /** 文件存储类型，2 表示归档存储，1 表示低频存储，0表示普通存储。 */
    type: number;
    /** 文件上传时间 */
    putTime: string;
    /** 文件md5值 */
    md5: string;
    /** 上传人 */
    uploader: string;
    /** 文件备注 */
    mark: string;
  };

  type SFileList = {
    /** 文件列表 */
    list: SFileInfo[];
    /** 分页标志，空则代表加载完毕 */
    marker: string;
  };

  type SpaceInfo = {
    /** 当月的X号 */
    times: number[];
    /** 对应天数的容量, byte单位 */
    datas: number[];
  };

  type SseSseParams = {
    uid: number;
  };

  type StorageDeleteDto = {
    /** 需要删除的文件ID列表 */
    ids: number[];
  };

  type StorageInfo = {
    /** 文件ID */
    id: number;
    /** 文件名 */
    name: string;
    /** 文件扩展名 */
    extName: string;
    /** 文件路径 */
    path: string;
    /** 文件类型 */
    type: string;
    /** 大小 */
    size: string;
    /** 上传时间 */
    createdAt: string;
    /** 上传者 */
    username: string;
  };

  type StorageListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 文件名 */
    name: string;
    /** 文件后缀 */
    extName: string;
    /** 文件类型 */
    type: string;
    /** 大小 */
    size: string;
    /** 上传时间 */
    time: string[];
    /** 上传者 */
    username: string;
    _t?: number;
  };

  type String = {};

  type TaskDeleteParams = {
    id: number;
  };

  type TaskDto = {
    /** 任务名称 */
    name: string;
    /** 调用的服务 */
    service: string;
    /** 任务类别：cron | interval */
    type: 0 | 1;
    /** 任务状态 */
    status: 0 | 1;
    /** 开始时间 */
    startTime?: string;
    /** 结束时间 */
    endTime?: string;
    /** 限制执行次数，负数则无限制 */
    limit?: number;
    /** cron表达式 */
    cron: string;
    /** 执行间隔，毫秒单位 */
    every?: number;
    /** 执行参数 */
    data?: string;
    /** 任务备注 */
    remark?: string;
  };

  type TaskEntity = {
    /** 任务名 */
    name: string;
    /** 任务标识 */
    service: string;
    /** 任务类型 0cron 1间隔 */
    type: number;
    /** 任务状态 0禁用 1启用 */
    status: number;
    /** 开始时间 */
    startTime: string;
    /** 结束时间 */
    endTime: string;
    /** 间隔时间 */
    limit: number;
    /** cron表达式 */
    cron: string;
    /** 执行次数 */
    every: number;
    /** 任务参数 */
    data: string;
    /** 任务配置 */
    jobOpts: string;
    /** 任务描述 */
    remark: string;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type TaskInfoParams = {
    id: number;
  };

  type TaskListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 任务名称 */
    name?: string;
    /** 调用的服务 */
    service?: string;
    /** 任务类别：cron | interval */
    type?: 0 | 1;
    /** 任务状态 */
    status?: 0 | 1;
    /** 开始时间 */
    startTime?: string;
    /** 结束时间 */
    endTime?: string;
    /** 限制执行次数，负数则无限制 */
    limit?: number;
    /** cron表达式 */
    cron?: string;
    /** 执行间隔，毫秒单位 */
    every?: number;
    /** 执行参数 */
    data?: string;
    /** 任务备注 */
    remark?: string;
    _t?: number;
  };

  type TaskLogEntity = {
    /** 任务状态：0失败，1成功 */
    status: number;
    /** 任务日志信息 */
    detail: string;
    /** 任务耗时 */
    consumeTime: number;
    task: TaskEntity;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type TaskOnceParams = {
    id: number;
  };

  type TaskStartParams = {
    id: number;
  };

  type TaskStopParams = {
    id: number;
  };

  type TaskUpdateDto = {
    /** 任务名称 */
    name?: string;
    /** 调用的服务 */
    service?: string;
    /** 任务类别：cron | interval */
    type?: 0 | 1;
    /** 任务状态 */
    status?: 0 | 1;
    /** 开始时间 */
    startTime?: string;
    /** 结束时间 */
    endTime?: string;
    /** 限制执行次数，负数则无限制 */
    limit?: number;
    /** cron表达式 */
    cron?: string;
    /** 执行间隔，毫秒单位 */
    every?: number;
    /** 执行参数 */
    data?: string;
    /** 任务备注 */
    remark?: string;
  };

  type TaskUpdateParams = {
    id: number;
  };

  type TodoDeleteParams = {
    id: number;
  };

  type TodoDto = {
    /** 名称 */
    value: string;
  };

  type TodoEntity = {
    /** todo */
    value: string;
    /** todo */
    status: boolean;
    user: UserEntity;
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type TodoInfoParams = {
    id: number;
  };

  type TodoListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 名称 */
    value: string;
    _t?: number;
  };

  type TodoUpdateDto = {
    /** 名称 */
    value?: string;
  };

  type TodoUpdateParams = {
    id: number;
  };

  type TreeResult = {
    id: number;
    parentId: number;
    children: string[];
  };

  type UploadResult = {
    /** 文件名 */
    name: string;
    /** 文件在对象存储中的路径 */
    path: string;
    /** 是否已提交审核（普通用户上传） */
    pending?: boolean;
    /** 审核记录ID */
    reviewId?: number;
  };

  type UserDeleteParams = {
    id: string | number;
  };

  type UserDto = {
    /** 头像 */
    avatar?: string;
    /** 登录账号 */
    username: string;
    /** 登录密码 */
    password: string;
    /** 归属角色 */
    roleIds: number[];
    /** 归属大区 */
    deptId?: number;
    /** 昵称 */
    nickname: string;
    /** 邮箱 */
    email: string;
    /** 手机号 */
    phone?: string;
    /** QQ */
    qq?: string;
    /** 备注 */
    remark?: string;
    /** 状态 */
    status: 0 | 1;
    /** 是否审计人员（0=否，1=是） */
    isAuditor?: 0 | 1;
    /** 审计部门范围（部门 ID 数组） */
    auditDeptIds?: number[];
  };

  type UserEntity = {
    username: string;
    password: string;
    psalt: string;
    nickname: string;
    avatar: string;
    qq: string;
    email: string;
    phone: string;
    remark: string;
    status: number;
    isAuditor: number;
    roles: RoleEntity[];
    dept: DeptEntity;
    accessTokens: AccessTokenEntity[];
    auditDeptIds: number[];
    id: number;
    createdAt: string;
    updatedAt: string;
  };

  type UserListParams = {
    page?: number;
    pageSize?: number;
    field?: string;
    order?: 'ASC' | 'DESC';
    /** 头像 */
    avatar?: string;
    /** 登录账号 */
    username?: string;
    /** 登录密码 */
    password?: string;
    /** 归属角色 */
    roleIds?: number[];
    /** 归属大区 */
    deptId?: number;
    /** 昵称 */
    nickname?: string;
    /** 邮箱 */
    email?: string;
    /** 手机号 */
    phone?: string;
    /** QQ */
    qq?: string;
    /** 备注 */
    remark?: string;
    /** 状态 */
    status?: 0 | 1;
    _t?: number;
  };

  type UserPasswordDto = {
    /** 更改后的密码 */
    password: string;
  };

  type UserPasswordParams = {
    id: number;
  };

  type UserReadParams = {
    id: number;
  };

  type UserUpdateDto = {
    /** 头像 */
    avatar?: string;
    /** 登录账号 */
    username?: string;
    /** 登录密码 */
    password?: string;
    /** 归属角色 */
    roleIds?: number[];
    /** 归属大区 */
    deptId?: number;
    /** 昵称 */
    nickname?: string;
    /** 邮箱 */
    email?: string;
    /** 手机号 */
    phone?: string;
    /** QQ */
    qq?: string;
    /** 备注 */
    remark?: string;
    /** 状态 */
    status?: 0 | 1;
    /** 是否审计人员（0=否，1=是） */
    isAuditor?: 0 | 1;
    /** 审计部门范围（部门 ID 数组） */
    auditDeptIds?: number[];
  };

  type UserUpdateParams = {
    id: number;
  };

  /** ==================== 模型网关 Gateway ==================== */

  type GwChannelListParams = {
    page?: number;
    pageSize?: number;
    name?: string;
    status?: number;
    type?: number;
  };

  type GwChannel = {
    id: number;
    type: number;
    name: string;
    status: number;
    base_url: string;
    models: string;
    weight: number;
    priority: number;
    response_time: number;
    used_quota: number;
    created_time?: number;
    test_model?: string;
    tag?: string;
    remark?: string;
    model_count?: number;
    model_mapping_parsed?: Record<string, string>;
    platform_registered_models?: number;
    test_summary?: {
      status: 'untested' | 'pass' | 'fail' | 'incomplete';
      tested_at: string | null;
      model: string | null;
      latency_ms: number | null;
    };
  };

  type GwChannelPageResult = {
    items?: GwChannel[];
    page?: number;
    page_size?: number;
    total?: number;
  };

  type GwChannelCreateDto = {
    name: string;
    /** 协议类型（v2 仅支持 OpenAI 兼容=1，缺省按 1） */
    type?: number;
    base_url: string;
    key: string;
    models?: string;
    model_mapping?: string;
    test_model?: string;
    priority?: number;
    weight?: number;
    tag?: string;
    remark?: string;
    /** 初始状态：1 启用（默认）/ 2 手动禁用（创建时直接落库） */
    status?: number;
  };

  type GwChannelUpdateDto = Partial<GwChannelCreateDto>;

  type GwChannelModelSync = {
    status: 'complete' | 'incomplete';
    failures: { model: string; message: string }[];
  };

  type GwDeepTestResult = {
    all_pass: boolean;
    items: {
      test_type: string;
      result: 'pass' | 'fail' | 'skipped';
      latency_ms?: number | null;
      detail?: Record<string, any> | null;
    }[];
    retest_model?: string;
  };

  /** 保存前预连接测试结果（直连上游 chat/completions） */
  type GwTestRemoteResult = {
    ok: boolean;
    latency_ms?: number;
    message: string;
    model?: string;
    upstream_model?: string;
  };

  type GwTestHistoryParams = {
    id: number;
    page?: number;
    pageSize?: number;
    test_type?: string;
  };

  type GwTestRecord = {
    id: number;
    channelId: number;
    testType: string;
    result: 'pass' | 'fail' | 'skipped';
    latencyMs?: number;
    detail?: Record<string, any>;
    testedBy: number;
    testedAt: string;
  };

  type GwTestRecordPageResult = {
    items?: GwTestRecord[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  type GwModelListParams = {
    page?: number;
    pageSize?: number;
    display_name?: string;
    channel_id?: number;
    status?: 'draft' | 'enabled' | 'disabled' | 'blocked';
    vendor?: string;
  };

  type GwModel = {
    id: number;
    displayName: string;
    channelIds: number[];
    channel_names?: string[];
    channel_name?: string;
    upstreamName?: string;
    routes?: { channel_id: number; channel_name: string; upstream_name: string }[];
    vendor?: string;
    capabilities?: Record<string, any>;
    description?: string;
    contextWindow?: number;
    price?: GwModelPriceDto | null;
    status: 'draft' | 'enabled' | 'disabled' | 'blocked';
    channels?: { id: number; name: string; status: number | null; base_url?: string | null }[] | null;
  };

  type GwModelPageResult = {
    items?: GwModel[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  /** 我的可用模型结果（models/mine）：account_ready=false 表示额度账户未初始化 */
  type GwModelMinePageResult = {
    items?: GwModel[];
    total?: number;
    page?: number;
    page_size?: number;
    account_ready?: boolean;
  };

  type GwModelPriceDto = {
    input_yuan?: number;
    output_yuan?: number;
    mode?: 'tiered' | 'ratio' | 'expression' | 'per_call';
    expr?: string;
    synced_at?: string;
    version?: string;
    per_request_yuan?: number;
    stale?: boolean;
  };

  type GwModelPriceUpdateDto = {
    expected_version?: string;
    input_yuan: number;
    output_yuan?: number;
  };

  type GwConversationLogListParams = {
    scope?: 'self' | 'org';
    result?: 'success' | 'failure' | 'unknown';
    page?: number;
    pageSize?: number;
    platform_user_id?: number;
    platform_username?: string;
    request_id?: string;
    conversation_id?: string;
    user_id?: number;
    model_name?: string;
    token_name?: string;
    is_stream?: boolean;
    start_timestamp?: number;
    end_timestamp?: number;
  };

  type GwConversationLog = {
    result?: 'success' | 'failure' | 'unknown';
    capture_status?: 'captured' | 'missing';
    attempt_count?: number;
    upstream_status_code?: number | null;
    error_code?: string | null;
    error_type?: string | null;
    /** settled=已获取计费；missing=未匹配到；unavailable=计费查询暂不可用。 */
    billing_status?: 'settled' | 'missing' | 'unavailable';
    quota_raw?: string | null;
    /** 与数据概览一致的元金额，保留单次调用精度。 */
    amount?: number | null;
    prompt_tokens?: number | null;
    completion_tokens?: number | null;
    platform_user_id?: number | null;
    platform_username?: string | null;
    id: number;
    request_id: string;
    conversation_id: string;
    user_id: number;
    token_id: number;
    token_name: string;
    model_name: string;
    ip: string;
    created_at: number;
    use_time: number;
    relay_format: string;
    is_stream: boolean;
    status_code: number | null;
    finish_reason: string;
    request_body?: string | null;
    response_body?: string | null;
  };

  type GwConversationLogPageResult = {
    can_manage?: boolean;
    items?: GwConversationLog[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  /** 会话 trace 分组（同一 conversation_id 的轮次一组；无会话 id 的记录按消息前缀链串联为推断会话组） */
  type GwConversationLogTraceGroup = {
    conversation_id: string | null;
    /** true=无会话 ID 但按消息前缀链推断为同一会话（多轮串联） */
    inferred?: boolean;
    turns?: GwConversationLog[];
  };

  type GwAccountListParams = {
    page?: number;
    pageSize?: number;
    keyword?: string;
    init_status?: 'pending' | 'initialized' | 'failed';
  };

  type GwAccount = {
    id: number;
    userId: number;
    newapiUserId: number;
    newapiUsername: string;
    username?: string;
    displayName?: string;
    initStatus: 'pending' | 'initialized' | 'failed';
    initError?: string;
    naStatus: number;
  };

  type GwAccountPageResult = {
    items?: GwAccount[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  type GwEmployeeListParams = {
    page?: number;
    pageSize?: number;
    keyword?: string;
    status?: 'all' | 'enabled' | 'disabled';
  };

  type GwEmployeeRow = {
    id: number;
    name: string;
    username: string;
    email: string;
    department: string;
    enabled: boolean;
    account_status: 'pending' | 'initialized' | 'failed';
    account_error?: string | null;
    models: string[];
    quota: number;
    used_quota: number;
  };

  type GwEmployeePageResult = {
    items?: GwEmployeeRow[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  type GwAccountDetail = {
    user_id: number;
    newapi_user_id: number;
    newapi_username: string;
    init_status: string;
    init_error?: string;
    group?: string;
    status: number;
    quota?: number;
    used_quota?: number;
    request_count?: number;
  };

  type GwQuotaAdjustDto = {
    mode: 'add' | 'subtract' | 'override';
    value: number;
    reason: string;
  };

  type GwQuotaBatchAdjustDto = {
    user_ids: number[];
    mode: 'add' | 'subtract' | 'override';
    amount_yuan: number;
    reason: string;
  };

  type GwQuotaBatchAdjustResult = {
    results: { user_id: number; ok: boolean; before?: number | null; after?: number | null; error?: string }[];
    succeeded: number;
    failed: number;
  };

  type GwQuotaJournalParams = {
    userId: number;
    page?: number;
    pageSize?: number;
    start?: string;
    end?: string;
  };

  type GwJournalPageResult = {
    items?: {
      id: number;
      user_id: number;
      created_at: number;
      type: number;
      content: string;
      username: string;
      platform_user_id?: number | null;
      platform_username?: string | null;
      display_content?: string;
      quota?: number;
    }[];
    total?: number;
    page?: number;
    page_size?: number;
  };

  type GwMyUsage = {
    user_id: number;
    window_days: number;
    quota: number;
    tokens: number;
    request_count: number;
  };

  /** ==================== 模型授权（M7~M11，gwGrant.ts 手写封装使用） ==================== */

  /** 授权对象类型 */
  type GwGrantSubjectType = 'USER' | 'ROLE';

  /** 授权台账条目（gw_model_grants） */
  type GwGrantItem = {
    id: number;
    subjectType: GwGrantSubjectType;
    subjectId: number;
    modelId: number;
    grantedBy: number;
    note: string | null;
    /** ISO8601，null=长期有效 */
    expiresAt: string | null;
    /** active=有效 revoked=已撤销 */
    status: string;
    createdAt: string;
    updatedAt: string;
    /** 关联展示字段 */
    modelDisplayName: string | null;
    subjectName: string | null;
  };

  /** M9 台账查询参数 */
  type GwGrantListParams = {
    page?: number;
    pageSize?: number;
    subject_type?: GwGrantSubjectType;
    subject_id?: number;
    model_id?: number;
    /** 是否只看有效授权，默认 true */
    active_only?: boolean;
  };

  /** M9 台账分页结果 */
  type GwGrantPageResult = {
    items: GwGrantItem[];
    total: number;
    page: number;
    pageSize: number;
  };

  /** M7 单条授权项 */
  type GwGrantItemDto = {
    model_id: number;
    note?: string;
    /** ISO8601，不传表示长期有效 */
    expires_at?: string;
  };

  /** M7 全量替换授权集请求体（items 里没有的存量 active 全部撤销） */
  type GwGrantReplaceDto = {
    subject_type: GwGrantSubjectType;
    subject_id: number;
    items: GwGrantItemDto[];
  };

  /** M7 替换结果 */
  type GwGrantReplaceResult = {
    subjectType: GwGrantSubjectType;
    subjectId: number;
    granted: number;
    revoked: number;
    convergeRequired: boolean;
  };

  /** M8 撤销结果 */
  type GwGrantRevokeResult = {
    id: number;
    status: string;
    convergeRequired: boolean;
  };

  /** M10 有效授权集条目 */
  type GwGrantEffectiveItem = {
    modelId: number;
    displayName: string;
    enabled: boolean;
    /** false=账号/模型状态等原因导致暂不可用 */
    effective: boolean;
    reason: string | null;
  };

  /** M10 用户有效授权集 */
  type GwGrantEffectiveResult = {
    userId: number;
    items: GwGrantEffectiveItem[];
  };

  /** M11 收敛进度 */
  type GwGrantConvergeStatus = {
    pending: number;
    /** 近期连续失败的用户数（超过重试上限后丢弃，等全量兑底） */
    failedTracked: number;
    lastRunAt: string | null;
    note: string;
  };

  /** ---------------- MCP 接入管理 ---------------- */

  type McpCredentialStatus = {
    /** MCP 服务地址 */
    mcpServiceUrl: string;
    /** 密钥状态：not_active|active|disabled */
    status: 'not_active' | 'active' | 'disabled';
    /** 脱敏指纹 */
    fingerprint?: string | null;
    /** 创建时间 */
    createdAt?: string | null;
    /** 最近使用时间 */
    lastUsedAt?: string | null;
    /** TeleAgent 配置示例（脱敏） */
    configExample?: string;
  };

  type McpCredentialResult = {
    /** MCP 服务地址 */
    mcpServiceUrl: string;
    /** 完整密钥（仅展示一次） */
    secret: string;
    /** 脱敏指纹 */
    fingerprint: string;
    /** TeleAgent 配置示例（含完整密钥） */
    configExample: string;
  };

  type McpUsageLogParams = {
    /** 页码 */
    page?: number;
    /** 每页条数 */
    pageSize?: number;
  };

  type McpUsageLog = {
    id: number;
    userId: number;
    action: string;
    result: 'success' | 'failed';
    detail?: string;
    createdAt: string;
    updatedAt: string;
  };

  type McpUsageLogResult = {
    items: McpUsageLog[];
    total: number;
    page: number;
    pageSize: number;
  };

  /** 可用 MCP 能力的来源分类 */
  type McpCapabilityCategory = 'builtin' | 'netdisk' | 'datasource';

  /** 当前用户可用的单个 MCP 能力 */
  type McpCapability = {
    /** 工具名（MCP tools/list 中的 name） */
    name: string;
    /** 工具标题 */
    title: string;
    /** 工具说明，与 tools/list 一致 */
    description: string;
    /** 来源分类 */
    category: McpCapabilityCategory;
    /** 是否只读（数据源写入型能力为 false） */
    readOnly: boolean;
  };

  type McpCapabilityParams = {
    /** 页码 */
    page?: number;
    /** 每页条数 */
    pageSize?: number;
  };

  type McpCapabilityResult = {
    items: McpCapability[];
    total: number;
    page: number;
    pageSize: number;
  };

  type OperationLogInfo = {
    id: number;
    source: string;
    operatorId: number;
    operatorName?: string;
    targetUserId?: number;
    targetUserName?: string;
    module: string;
    action: string;
    targetType?: string;
    targetId?: string;
    targetName?: string;
    summary?: string;
    detail?: Record<string, any>;
    result: string;
    errorMsg?: string;
    ip?: string;
    ua?: string;
    requestId?: string;
    eventId?: string;
    taskId?: string;
    createdAt: string;
  };

  type LogOperationListParams = {
    page?: number;
    pageSize?: number;
    operatorName?: string;
    module?: string;
    action?: string;
    targetType?: string;
    targetName?: string;
    result?: string;
    time?: string[];
  };

  type BusinessEventDto = {
    taskId: string;
    action: 'submit' | 'confirm' | 'approve' | 'reject' | 'complete' | 'fail' | 'cancel';
    operatorId: number;
    operatorName?: string;
    workflowVersion?: string;
    targetSystem?: string;
    summary?: string;
    detail?: Record<string, any>;
    result?: string;
    errorMsg?: string;
    ip?: string;
    requestId?: string;
    eventId?: string;
  };
}
