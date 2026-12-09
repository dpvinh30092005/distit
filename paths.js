// Windows và macOS (mặc định) không phân biệt hoa thường trong tên file, Linux thì có.
// Nên "A" và "a" có thể là cùng một chỗ hoặc là hai chỗ khác nhau, tùy máy. Hỏi thẳng hệ
// điều hành: hai đường dẫn cùng trỏ tới một file/thư mục thì cùng thiết bị và cùng inode.
import { stat } from "node:fs/promises";

export async function sameEntry(a, b) {
  if (a === b) return true;
  try {
    const [x, y] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}
