const PAIRS = [1, 2, 3, 4, 5, 6]

export default function PairRange({ from, to, onFromChange, onToChange }) {
  return (
    <>
      <label className="label">
        С пары
        <select className="input" value={from} onChange={event => onFromChange(Number(event.target.value))}>
          {PAIRS.filter(pair => pair <= to).map(pair => <option key={pair}>{pair}</option>)}
        </select>
      </label>
      <label className="label">
        По пару
        <select className="input" value={to} onChange={event => onToChange(Number(event.target.value))}>
          {PAIRS.filter(pair => pair >= from).map(pair => <option key={pair}>{pair}</option>)}
        </select>
      </label>
    </>
  )
}
