/** 与文件系统扩展名规则一致：只取最后一个点，单独的隐藏文件名不视为后缀。 */
export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 && name !== '..' ? name.slice(index) : '';
}
