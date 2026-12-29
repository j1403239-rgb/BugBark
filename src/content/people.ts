import { colorOf } from "../core/colors";
import { isEqual } from "../core/equal";
import type { Person, PersonView } from "../core/types";
import { closeButton } from "../ui/close";
import { h } from "../ui/dom";
import { type Layer, setColor } from "./layer";

/** 人ごとに表示を切り替える一覧（F-07）。開いたまま、下のページを見ながら切り替えられる */
export class PeopleList {
  private readonly toggle = h("button", { type: "button", className: "corner people-toggle", hidden: true });
  private readonly list = h("ul");
  private readonly panel: HTMLElement;
  private people: PersonView[] = [];
  private boxes: HTMLInputElement[] = [];
  /** 切り替えを保存している途中の数 */
  private saving = 0;

  constructor(
    private readonly layer: Layer,
    private readonly onChange: (personId: string, hidden: boolean) => Promise<void>,
  ) {
    this.panel = h(
      "section",
      { className: "card people", hidden: true },
      closeButton(() => this.open(false)),
      h("strong", {}, "表示する人"),
      this.list,
    );
    this.toggle.addEventListener("click", () => this.open(this.panel.hidden === true));
    layer.root.append(this.panel, this.toggle);
  }

  update(people: PersonView[]): void {
    const isSame = isEqual(people.map(withoutHidden), this.people.map(withoutHidden));
    this.people = people;
    // 選んでいるチェックボックスを見失わないよう、人が変わったときだけ作り直す
    if (!isSame) {
      this.boxes = people.map(() => h("input", { type: "checkbox" }));
      this.list.replaceChildren(...people.map((person, i) => this.createRow(person, this.boxes[i]!)));
    }
    // 1人だけなら切り替える必要がない。その人をOFFにしているときは、戻せるように出す
    this.toggle.hidden = people.length < 2 && !people.some(({ hidden }) => hidden);
    if (this.toggle.hidden) this.open(false);
    this.showState();
  }

  private showState(): void {
    // 続けて切り替えている間は、前の結果で戻さない
    if (this.saving > 0) return;
    this.people.forEach(({ hidden }, i) => {
      this.boxes[i]!.checked = !hidden;
    });
    const shown = this.people.filter(({ hidden }) => !hidden).length;
    this.toggle.textContent = `表示する人 ${shown}/${this.people.length}`;
  }

  private open(open: boolean): void {
    this.panel.hidden = !open;
    this.toggle.ariaExpanded = String(open);
  }

  private createRow({ id, name, color }: Person, box: HTMLInputElement): HTMLElement {
    box.addEventListener("change", async () => {
      this.saving++;
      try {
        await this.onChange(id, !box.checked);
      } catch (error) {
        this.layer.notify(error instanceof Error ? error.message : "切り替えられませんでした。");
      }
      this.saving--;
      this.showState();
    });
    const row = h("li", {}, h("label", {}, box, name));
    setColor(row, colorOf(color));
    return row;
  }
}

const withoutHidden = ({ id, name, color }: PersonView): Person => ({ id, name, color });
