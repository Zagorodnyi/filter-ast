# @sirzag/filter-ast

Turns a declarative filter object with operator strings into a database-agnostic filter tree.

## Install

```sh
npm install @sirzag/filter-ast
```

```sh
bun add @sirzag/filter-ast
```

## Quick start

```ts
import { buildAbstractFilterTree } from "@sirzag/filter-ast";

buildAbstractFilterTree({
  status: "$in(active,pending)",
  age: "$gte(18)",
  name: "John",
});
```

```js
[
  {
    joinLogic: 'and',
    conditions: [
      { field: 'status', operator: 'in', value: [ 'active', 'pending' ] },
      { field: 'age', operator: 'gte', value: '18' },
      { field: 'name', operator: 'eq', value: 'John' }
    ]
  }
]
```

The package has named exports only: `buildAbstractFilterTree`, `$and`, `$or`, `joinOr`, `isFilterGroup`, `QueryHelpers`, `FilterError`, and the types `FilterGroup`, `FilterCondition`, `FilterExpression`, `FilterValue`, `FilterFieldValue`, `FilterInput`, `LogicalOperator`, `Operator`, `ParsedOperator`.

## Filter syntax

### Bare values

A value that is not an operator string becomes an `eq` condition and is passed through as is. `undefined` fields are dropped.

```ts
buildAbstractFilterTree({ name: "John", age: 30, deletedAt: null, archived: undefined });
```

```js
[
  {
    joinLogic: 'and',
    conditions: [
      { field: 'name', operator: 'eq', value: 'John' },
      { field: 'age', operator: 'eq', value: 30 },
      { field: 'deletedAt', operator: 'eq', value: null }
    ]
  }
]
```

A string that starts with `$` but is not a known `$operator(payload)` is also matched literally (`"$100"` → `eq "$100"`).

An array becomes an `in` condition. The array is passed through as is, and its elements are not coerced: `{ id: [1, "2"] }` → `in [ 1, '2' ]`. An empty array stays an empty list, like `$in()`.

### Operators

An operator string has the form `$operator(payload)`. An empty or whitespace-only payload (`$eq()`, `$eq( )`) drops the condition, except for `$in` and `$not_in`, where `$in()` and `$in( )` are kept as an empty list. A quoted blank is a value: `$eq(" ")` → `' '`.

| Input | Output `operator` | Example | Output `value` |
|---|---|---|---|
| `$eq` | `eq` | `$eq(42)` | `'42'` |
| `$ne` | `ne` | `$ne(42)` | `'42'` |
| `$not` | `not` | `$not(42)` | `'42'` |
| `$gt` | `gt` | `$gt(10)` | `'10'` |
| `$gte` | `gte` | `$gte(10)` | `'10'` |
| `$lt` | `lt` | `$lt(10)` | `'10'` |
| `$lte` | `lte` | `$lte(10)` | `'10'` |
| `$in` | `in` | `$in(1,2,3)` | `[ '1', '2', '3' ]` |
| `$not_in` | `not_in` | `$not_in(a,b)` | `[ 'a', 'b' ]` |
| `$contains` | `contains` | `$contains(foo)` | `'foo'` |
| `$has` | `has` | `$has(tag)` | `'tag'` |
| `$like` | `like` | `$like(%john%)` | `'%john%'` |
| `$between` | `between` | `$between(1,10)` | `[ '1', '10' ]` |

`$in`, `$not_in` and `$between` split the payload on `,`; every other operator keeps commas as part of the value. An item that starts with `"` keeps its commas up to the next `"` not preceded by `\`: `$in("a,b",c)` → `[ 'a,b', 'c' ]`. Inside a quoted item, `\"` is a literal `"`: `$in("a\"b,c",d)` → `[ 'a"b,c', 'd' ]`. Escaped quotes do not protect commas (`$in(\"a,b\")` → `[ '\\"a', 'b\\"' ]`), and an unterminated `"` is ordinary text (`$in("a,b)` → `[ '"a', 'b' ]`).

## Value coercion

The parser does not know column types, so it never converts text to numbers. Every operator payload, and every element of `$in`/`$not_in`/`$between`, is read with one rule. This includes `$like`, `$contains` and `$has`. The first matching step wins:

1. Wrapped in double quotes → the inner string, verbatim except `\"`, which becomes `"`. Other backslashes stay. `\"...\"` keeps the quotes.
2. `true`, `false`, `null` → the literal. `undefined` is not a literal and stays a string.
3. Anything else → the trimmed string.

Numbers, leading zeros, exponents, hex and `n`-suffixed text stay strings exactly as written. Cast them with your schema before they reach the database. Bare values keep their JavaScript types: `{ age: 30 }` → `30`.

| Payload | Value |
|---|---|
| `$eq(007)` | `'007'` |
| `$eq(0088664)` | `'0088664'` |
| `$eq(1188744)` | `'1188744'` |
| `$eq(-1.50)` | `'-1.50'` |
| `$eq(1e3)` | `'1e3'` |
| `$eq(0x10)` | `'0x10'` |
| `$eq(123n)` | `'123n'` |
| `$eq(9007199254740993)` | `'9007199254740993'` |
| `$eq(true)` | `true` |
| `$eq("true")` | `'true'` |
| `$eq(null)` | `null` |
| `$eq("null")` | `'null'` |
| `$eq(undefined)` | `'undefined'` |
| `$eq(\"quoted\")` | `'"quoted"'` |
| `$eq("a\"b")` | `'a"b'` |
| `$gt(2024-01-01)` | `'2024-01-01'` |
| `$in(1,"2",true,null)` | `[ '1', '2', true, null ]` |

Quote `true`, `false` and `null` to keep them as text.

### `$between`

`$between` takes exactly two values. Both must be numeric or both non-numeric, and the first must be less than or equal to the second. Both values are returned as written.

| Payload | Result |
|---|---|
| `$between(1,10)` | `[ '1', '10' ]` |
| `$between(007,10)` | `[ '007', '10' ]` |
| `$between(-5,1.5)` | `[ '-5', '1.5' ]` |
| `$between(2024-01-01,2024-12-31)` | `[ '2024-01-01', '2024-12-31' ]` |
| `$between(1,abc)` | throws `$between operator values must both be numeric or both be non-numeric` |
| `$between(1,10n)` | throws `$between operator values must both be numeric or both be non-numeric` |
| `$between(,5)` | throws `$between operator requires exactly 2 values` |
| `$between(10,9)` | throws `First value in $between must be less than or equal to second value` |
| `$between(0xf,0x10)` | throws `First value in $between must be less than or equal to second value` |
| `$between(true,false)` | throws `$between operator received an unsupported value type (boolean or null)` |

- A value is numeric when it starts with a digit, or with `-` followed by a digit, has no `0x`, `0b` or `0o` prefix, and `Number()` reads it as a finite number. Quotes do not matter: `$between("9","10")` is numeric.
- Numeric pairs are ordered by `Number()` value. Values that differ only beyond double precision compare as equal and pass: `$between(9007199254740993,9007199254740992)` → `[ '9007199254740993', '9007199254740992' ]`.
- Other strings are ordered with JavaScript string comparison. ISO dates in one format order correctly: `$between(2024-09-01,2024-10-01)` → `[ '2024-09-01', '2024-10-01' ]`. Mixed or non-ISO formats can throw on a valid range: `$between(9/1/2024,10/1/2024)` throws `First value in $between must be less than or equal to second value`. `Date.prototype.toString()` output also orders incorrectly. Hex compares as text: `$between(0xf,0x10)` throws because `'0xf' > '0x10'`.

## Groups

### `$and`

```ts
import { buildAbstractFilterTree, $and } from "@sirzag/filter-ast";

buildAbstractFilterTree({ name: "John", [$and]: { age: "$gte(18)", country: "UA" } });
```

```js
[
  {
    joinLogic: 'and',
    conditions: [
      { field: 'name', operator: 'eq', value: 'John' },
      {
        joinLogic: 'and',
        conditions: [
          { field: 'age', operator: 'gte', value: '18' },
          { field: 'country', operator: 'eq', value: 'UA' }
        ]
      }
    ]
  }
]
```

### `$or`

One object can hold several `[$or]` branches. The remaining fields of that object become the first branch.

```ts
import { buildAbstractFilterTree, $or } from "@sirzag/filter-ast";

buildAbstractFilterTree({
  status: "active",
  [$or]: { role: "admin" },
  [$or]: { role: "owner", verified: true },
});
```

```js
[
  {
    joinLogic: 'or',
    conditions: [
      {
        joinLogic: 'and',
        conditions: [ { field: 'status', operator: 'eq', value: 'active' } ]
      },
      {
        joinLogic: 'and',
        conditions: [ { field: 'role', operator: 'eq', value: 'admin' } ]
      },
      {
        joinLogic: 'and',
        conditions: [
          { field: 'role', operator: 'eq', value: 'owner' },
          { field: 'verified', operator: 'eq', value: true }
        ]
      }
    ]
  }
]
```

### `joinOr`

`joinOr` joins the fields of one level with OR, without creating a nested group.

```ts
import { buildAbstractFilterTree, $and, joinOr } from "@sirzag/filter-ast";

buildAbstractFilterTree({
  name: "John",
  [$and]: joinOr({ createdAt: "$lte(2020-01-04)", twoFactorEnabled: true }),
});
```

```js
[
  {
    joinLogic: 'and',
    conditions: [
      { field: 'name', operator: 'eq', value: 'John' },
      {
        joinLogic: 'or',
        conditions: [
          { field: 'createdAt', operator: 'lte', value: '2020-01-04' },
          { field: 'twoFactorEnabled', operator: 'eq', value: true }
        ]
      }
    ]
  }
]
```

At the root, `buildAbstractFilterTree(joinOr({ a: 1, b: 2 }))` returns:

```js
[
  {
    joinLogic: 'or',
    conditions: [ { field: 'a', operator: 'eq', value: 1 }, { field: 'b', operator: 'eq', value: 2 } ]
  }
]
```

## Output shape

`buildAbstractFilterTree` returns `FilterGroup[]`: an empty array for `undefined`, `null`, or a filter with no conditions left, otherwise one root group. A group whose conditions were all dropped (`undefined` fields, empty payloads, empty nested groups) is dropped at every depth, so `{ x: 1, [$or]: { a: undefined } }` matches `x = 1`, never everything. Any other non-object root, and any array, throws `TypeError: Filter must be a non-array object`.

```ts
type ParsedOperator =
  | "eq" | "ne" | "not" | "gt" | "gte" | "lt" | "lte"
  | "in" | "not_in" | "contains" | "has" | "like" | "between";

interface FilterCondition {
  field: string;
  operator: ParsedOperator;
  value: unknown;
}

interface FilterGroup {
  joinLogic: "or" | "and";
  conditions: Array<FilterCondition | FilterGroup>;
}
```

`isFilterGroup` tells groups and conditions apart:

```ts
import { buildAbstractFilterTree, $and, isFilterGroup } from "@sirzag/filter-ast";

const [root] = buildAbstractFilterTree({ a: 1, [$and]: { b: 2 } });
root.conditions.map((c) => isFilterGroup(c)); // [ false, true ]
```

## Example: Translating the tree with Kysely

The package stops at the tree. What an operator means, how `null` compares and which SQL comes out are the consumer's decisions. One possible mapping onto a [Kysely](https://kysely.dev) `where` clause, `db` being a `Kysely` instance:

```ts
import { buildAbstractFilterTree, isFilterGroup, $and, joinOr } from "@sirzag/filter-ast";
import type { FilterExpression } from "@sirzag/filter-ast";
import type { Expression, ExpressionBuilder, SqlBool } from "kysely";

function toKysely(eb: ExpressionBuilder<any, any>, expr: FilterExpression): Expression<SqlBool> {
  if (isFilterGroup(expr)) {
    const parts = expr.conditions.map((c) => toKysely(eb, c));
    return expr.joinLogic === "and" ? eb.and(parts) : eb.or(parts);
  }
  const { field, operator, value } = expr;
  switch (operator) {
    case "eq": return eb(field, value === null ? "is" : "=", value);
    case "not": return eb(field, value === null ? "is not" : "!=", value);
    case "in": return eb(field, "in", value);
    case "between": return eb.between(field, (value as unknown[])[0], (value as unknown[])[1]);
    case "has": return eb(field, "@>", eb.val([value]));
    default: throw new Error(`Unsupported operator: ${operator}`);
  }
}

const tree = buildAbstractFilterTree({
  deletedAt: null,
  role: "$not(guest)",
  tags: "$has(vip)",
  [$and]: joinOr({ status: "$in(active,pending)", age: "$between(18,30)" }),
});

db.selectFrom("users").selectAll().where((eb) => eb.and(tree.map((g) => toKysely(eb, g))));
```

```sql
select * from "users"
where ("deletedAt" is null and "role" != $1 and "tags" @> $2 and ("status" in ($3, $4) or "age" between $5 and $6))
-- [ 'guest', [ 'vip' ], 'active', 'pending', '18', '30' ]
```

`has` is mapped to the Postgres array operator `@>` here; the remaining operators follow the same pattern. Operator values arrive as strings (`'18'`, `'30'`); cast them per column when your driver or database needs numbers. An empty tree compiles to `1 = 1`. `$in()` compiles to `in ()`, which Postgres rejects, so decide what an empty list means before this point. Validate `field` against the columns you expose before it reaches the query builder. Checked against Kysely 0.29.6.

## Errors

Every `$between` validation error is a `FilterError`. It extends `Error` and carries the field and the raw operator string:

```ts
import { buildAbstractFilterTree, FilterError } from "@sirzag/filter-ast";

try {
  buildAbstractFilterTree({ age: "$between(30,18)" });
} catch (error) {
  if (error instanceof FilterError) {
    error.name;    // 'FilterError'
    error.field;   // 'age'
    error.value;   // '$between(30,18)'
    error.message; // 'First value in $between must be less than or equal to second value'
  }
}
```

A non-object root throws a plain `TypeError`, not a `FilterError`.

## Performance

Cost of one `buildAbstractFilterTree` call, including allocation of the returned tree. Median of 11 rounds × 100 000 calls; each cell runs in its own process after a 20 000-call warm-up. **Hot** reuses one filter object. **Fresh** cycles through 4 096 distinct pre-built objects: construction is excluded, but every call sees a new object and new `$and`/`$or` symbols. Apple M4.

Bun 1.4.2

| Workload | Hot | Fresh |
|---|---|---|
| flat, 3 fields | 42.7 ns (23.4 M ops/s) | 45.8 ns (21.8 M ops/s) |
| operators, 5 fields | 155 ns (6.4 M ops/s) | 157 ns (6.4 M ops/s) |
| nested $and/$or, 3 levels | 209 ns (4.8 M ops/s) | 390 ns (2.6 M ops/s) |
| $in, 200 items | 2528 ns (396 K ops/s) | 2782 ns (360 K ops/s) |

Node v24.21.0

| Workload | Hot | Fresh |
|---|---|---|
| flat, 3 fields | 68.0 ns (14.7 M ops/s) | 63.8 ns (15.7 M ops/s) |
| operators, 5 fields | 242 ns (4.1 M ops/s) | 235 ns (4.3 M ops/s) |
| nested $and/$or, 3 levels | 475 ns (2.1 M ops/s) | 467 ns (2.1 M ops/s) |
| $in, 200 items | 3025 ns (331 K ops/s) | 3608 ns (277 K ops/s) |

Reproduce with `bun run bench`: builds `dist`, prints the table on Bun, then on Node. Workloads are defined in [`bench/bench.mjs`](./bench/bench.mjs).

## Limitations

- `$and` and `$or` work only as computed keys in object literals. They are not reusable symbols: each use creates a new key, so `obj[$and] = { a: 1 }` followed by `obj[$and]` returns `undefined`.
- Any symbol key whose description is `"or"` is treated as an OR branch. `{ a: 1, [Symbol("or")]: { b: 2 } }` builds an OR of `a` and `b`.
- Input types are compile-time only. `FilterInput` rejects functions, symbols and plain objects as field values, but field values are not checked at runtime.
- There are no adapters and no SQL generation. Field names are passed through unsanitized (`{ "name; DROP TABLE users": "x" }` → `field: 'name; DROP TABLE users'`). Never concatenate them into SQL.

## License

[MIT](./LICENSE)
