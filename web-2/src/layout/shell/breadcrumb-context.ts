import type { InjectionKey, Ref } from 'vue';

export interface TeachingCourseBreadcrumb {
  taskId: number;
  course: string;
}

// 详情页把已加载的课程名称提供给布局，不重复请求详情或修改路由元信息。
export const teachingCourseBreadcrumbKey: InjectionKey<Ref<TeachingCourseBreadcrumb | null>> = Symbol('teachingCourseBreadcrumb');
