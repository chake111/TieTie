import { useRef } from "react";

const shortcuts = [
  ["V", "选择"],
  ["H / 空格", "平移画布"],
  ["N", "添加便签"],
  ["R / O", "添加矩形 / 圆形"],
  ["F", "添加分区"],
  ["L", "添加连线"],
  ["P", "画笔"],
  ["C", "添加批注"],
  ["Shift + 点击", "增减选中"],
  ["Ctrl / ⌘ + A", "全选"],
  ["Ctrl / ⌘ + D", "复制选中对象"],
  ["Delete / Backspace", "删除选中对象"],
  ["Ctrl / ⌘ + Z", "撤销"],
  ["Ctrl / ⌘ + Shift + Z", "重做"],
  ["Esc", "取消或退出编辑"],
] as const;

export function ShortcutsModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        title="快捷键说明"
        aria-label="快捷键"
        onClick={() => dialog.current?.showModal()}
      >
        ?
      </button>
      <dialog
        ref={dialog}
        className="shortcuts-dialog"
        aria-labelledby="shortcuts-heading"
      >
        <header>
          <h2 id="shortcuts-heading">快捷键说明</h2>
          <button
            className="quiet-button"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </header>
        <dl>
          {shortcuts.map(([key, title]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{title}</dd>
            </div>
          ))}
        </dl>
      </dialog>
    </>
  );
}
