/** 인물 입력칸 자동완성 목록 — input의 list 속성에 id를 연결해 사용 */
export default function PersonOptions({ id, names }: { id: string; names: string[] }) {
  return (
    <datalist id={id}>
      {names.map(name => <option key={name} value={name} />)}
    </datalist>
  );
}
