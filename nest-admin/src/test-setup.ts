/**
 * Jest 全局 setup（nest-admin/package.json jest.setupFiles 引用）。
 *
 * reflect-metadata：NestJS 装饰器元数据在部分测试场景（依赖注入/实体装饰器）
 * 需要最先加载；纯函数测试不受影响。
 */
import 'reflect-metadata'
