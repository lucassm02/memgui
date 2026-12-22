//! Key query language, e.g. `key startswith 'user:' and ttl > 60 order by ttl limit 10`.

use regress::{Flags, Regex};

type Result<T> = std::result::Result<T, &'static str>;

/// Bounds the recursion, so a hostile query cannot overflow the stack.
const MAX_DEPTH: usize = 100;

#[derive(Default)]
pub struct Query {
    pub filter: Option<Filter>,
    pub order: Option<Order>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Key,
    Value,
    Ttl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Order {
    pub field: Field,
    pub descending: bool,
}

/// What is known about a key besides its name.
pub struct Details<'a> {
    pub value: &'a str,
    /// Seconds left, 0 when it never expires, `None` when the server cannot tell.
    pub ttl: Option<u64>,
}

pub enum Filter {
    And(Vec<Filter>),
    Or(Vec<Filter>),
    Not(Box<Filter>),
    Is(ValueType),
    In(Field, Vec<Literal>),
    Match(Field, Regex),
    Compare(Field, Operator, Literal),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ValueType {
    Number,
    Boolean,
    Null,
    Json,
    String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Operator {
    Equal,
    NotEqual,
    Greater,
    GreaterOrEqual,
    Less,
    LessOrEqual,
    In,
    Match,
    Contains,
    StartsWith,
    EndsWith,
}

pub enum Literal {
    Number(f64),
    String(String),
    Boolean(bool),
    Null,
    Regex { source: String, regex: Regex },
}

impl Query {
    pub fn parse(input: &str) -> Result<Self> {
        let tokens = tokenize(input)?;
        let (filter_tokens, rest) = tokens.split_at(filter_length(&tokens));
        let mut query = Self::default();

        if !filter_tokens.is_empty() {
            let mut parser = Parser::new(filter_tokens);
            query.filter = Some(parser.or(0)?);
            if parser.peek().is_some() {
                return Err("Invalid filter");
            }
        }

        let mut parser = Parser::new(rest);
        while parser.peek().is_some() {
            if parser.eat_word("order") {
                query.parse_order(&mut parser)?;
            } else if parser.eat_word("limit") {
                query.parse_limit(&mut parser)?;
            } else {
                return Err("Invalid query");
            }
        }
        Ok(query)
    }

    fn parse_order(&mut self, parser: &mut Parser) -> Result<()> {
        if self.order.is_some() {
            return Err("Duplicate order clause");
        }
        if !parser.eat_word("by") {
            return Err("Invalid order clause");
        }
        let field = field(&parser.word()?).ok_or("Invalid order field")?;
        let descending = !parser.eat_word("asc") && parser.eat_word("desc");
        self.order = Some(Order { field, descending });
        Ok(())
    }

    fn parse_limit(&mut self, parser: &mut Parser) -> Result<()> {
        if self.limit.is_some() {
            return Err("Duplicate limit clause");
        }
        match parser.next() {
            Some(Token::Number(limit)) if *limit > 0.0 => {
                self.limit = Some(integer(*limit).ok_or("Limit must be an integer")?);
            }
            _ => return Err("Invalid limit"),
        }
        if parser.eat_word("offset") {
            match parser.next() {
                Some(Token::Number(offset)) if *offset >= 0.0 => {
                    self.offset = Some(integer(*offset).ok_or("Offset must be an integer")?);
                }
                _ => return Err("Invalid offset"),
            }
        }
        Ok(())
    }

    /// Whether ordering by value should compare numbers, judging by the filter.
    pub fn orders_values_as_numbers(&self) -> bool {
        self.filter.as_ref().is_some_and(Filter::expects_numbers)
    }
}

impl Filter {
    /// `None` means that `details` are needed to decide.
    pub fn matches(&self, key: &str, details: Option<&Details>) -> Option<bool> {
        match self {
            Self::And(filters) => all(filters, |filter| filter.matches(key, details)),
            Self::Or(filters) => {
                all(filters, |filter| filter.matches(key, details).map(|m| !m)).map(|none| !none)
            }
            Self::Not(filter) => filter.matches(key, details).map(|matched| !matched),
            Self::Is(value_type) => details.map(|d| value_type_of(d.value) == *value_type),
            Self::In(Field::Key, items) => Some(items.iter().any(|item| item.text() == key)),
            Self::In(Field::Value, items) => details.map(|d| {
                items
                    .iter()
                    .any(|item| compare_value(d.value, Operator::Equal, item))
            }),
            Self::In(Field::Ttl, items) => details.map(|d| {
                items
                    .iter()
                    .any(|item| compare_ttl(d.ttl, Operator::Equal, item))
            }),
            Self::Match(Field::Key, regex) => Some(regex.find(key).is_some()),
            Self::Match(_, regex) => details.map(|d| regex.find(d.value).is_some()),
            Self::Compare(Field::Key, operator, literal) => {
                Some(compare_text(key, *operator, &literal.text()))
            }
            Self::Compare(Field::Value, operator, literal) => {
                details.map(|d| compare_value(d.value, *operator, literal))
            }
            Self::Compare(Field::Ttl, operator, literal) => {
                details.map(|d| compare_ttl(d.ttl, *operator, literal))
            }
        }
    }

    pub fn needs_only_key(&self) -> bool {
        match self {
            Self::And(filters) | Self::Or(filters) => filters.iter().all(Self::needs_only_key),
            Self::Not(filter) => filter.needs_only_key(),
            Self::Is(_) => false,
            Self::In(field, _) | Self::Match(field, _) | Self::Compare(field, _, _) => {
                *field == Field::Key
            }
        }
    }

    fn expects_numbers(&self) -> bool {
        use Operator::*;
        match self {
            Self::And(filters) | Self::Or(filters) => filters.iter().any(Self::expects_numbers),
            Self::Not(filter) => filter.expects_numbers(),
            Self::Is(value_type) => *value_type == ValueType::Number,
            Self::In(Field::Value, items) => {
                items.iter().any(|item| matches!(item, Literal::Number(_)))
            }
            Self::Compare(Field::Value, Greater | GreaterOrEqual | Less | LessOrEqual, _) => true,
            Self::Compare(Field::Value, Equal | NotEqual, literal) => {
                matches!(literal, Literal::Number(_))
            }
            _ => false,
        }
    }
}

/// Three-valued "and": any `false` decides, otherwise any unknown makes it unknown.
fn all(filters: &[Filter], matches: impl Fn(&Filter) -> Option<bool>) -> Option<bool> {
    let mut result = Some(true);
    for filter in filters {
        match matches(filter) {
            Some(false) => return Some(false),
            None => result = None,
            Some(true) => {}
        }
    }
    result
}

fn compare_text(text: &str, operator: Operator, target: &str) -> bool {
    match operator {
        Operator::Equal => text == target,
        Operator::NotEqual => text != target,
        Operator::Contains => text.contains(target),
        Operator::StartsWith => text.starts_with(target),
        Operator::EndsWith => text.ends_with(target),
        _ => false,
    }
}

fn compare_number(left: f64, operator: Operator, right: f64) -> bool {
    match operator {
        Operator::Equal => left == right,
        Operator::NotEqual => left != right,
        Operator::Greater => left > right,
        Operator::GreaterOrEqual => left >= right,
        Operator::Less => left < right,
        Operator::LessOrEqual => left <= right,
        _ => false,
    }
}

fn compare_ttl(ttl: Option<u64>, operator: Operator, literal: &Literal) -> bool {
    match (ttl, literal) {
        (Some(ttl), Literal::Number(number)) => compare_number(ttl as f64, operator, *number),
        _ => false,
    }
}

fn compare_value(value: &str, operator: Operator, literal: &Literal) -> bool {
    use Operator::*;
    match (operator, literal) {
        (Greater | GreaterOrEqual | Less | LessOrEqual, _) => {
            let number = match literal {
                Literal::Number(number) => Some(*number),
                _ => parse_number(&literal.text()),
            };
            match (parse_number(value), number) {
                (Some(left), Some(right)) => compare_number(left, operator, right),
                _ => false,
            }
        }
        (Equal | NotEqual, Literal::Number(number)) => match parse_number(value) {
            Some(value) => compare_number(value, operator, *number),
            None => operator == NotEqual,
        },
        (Equal | NotEqual, Literal::Boolean(boolean)) => {
            let equal = value
                .trim()
                .eq_ignore_ascii_case(if *boolean { "true" } else { "false" });
            equal == (operator == Equal)
        }
        (Equal | NotEqual, Literal::Null) => (value.trim() == "null") == (operator == Equal),
        _ => compare_text(value, operator, &literal.text()),
    }
}

/// Plain decimals only: no exponent, no leading `+` or `.`.
pub fn parse_number(text: &str) -> Option<f64> {
    let text = text.trim();
    (number_length(text.chars()) == Some(text.len()))
        .then(|| text.parse().ok())
        .flatten()
        .filter(|number: &f64| number.is_finite())
}

/// Length of the number at the start: `-?\d+(\.\d+)?`
fn number_length(characters: impl Iterator<Item = char>) -> Option<usize> {
    let mut characters = characters.peekable();
    let mut length = usize::from(characters.next_if_eq(&'-').is_some());
    let mut digits = 0;
    while characters.next_if(char::is_ascii_digit).is_some() {
        digits += 1;
    }
    if digits == 0 {
        return None;
    }
    length += digits;
    if characters.next_if_eq(&'.').is_some() {
        let decimals = characters.take_while(char::is_ascii_digit).count();
        if decimals > 0 {
            length += 1 + decimals;
        }
    }
    Some(length)
}

fn value_type_of(value: &str) -> ValueType {
    let value = value.trim();
    let wrapped = |open, close| value.starts_with(open) && value.ends_with(close);
    if parse_number(value).is_some() {
        ValueType::Number
    } else if value == "true" || value == "false" {
        ValueType::Boolean
    } else if value == "null" {
        ValueType::Null
    } else if (wrapped('{', '}') || wrapped('[', ']'))
        && serde_json::from_str::<serde::de::IgnoredAny>(value).is_ok()
    {
        ValueType::Json
    } else {
        ValueType::String
    }
}

impl Literal {
    fn text(&self) -> String {
        match self {
            // Adding zero turns -0 into 0, which JavaScript never prints as "-0".
            Self::Number(number) => (number + 0.0).to_string(),
            Self::String(text) => text.clone(),
            Self::Boolean(boolean) => boolean.to_string(),
            Self::Null => "null".to_owned(),
            Self::Regex { source, .. } => source.clone(),
        }
    }
}

#[derive(Debug, PartialEq)]
enum Token {
    Open,
    Close,
    Comma,
    Operator(Operator),
    Word(String),
    Number(f64),
    String(String),
    Regex { source: String, flags: String },
}

fn tokenize(input: &str) -> Result<Vec<Token>> {
    let input: Vec<char> = input.chars().collect();
    let mut tokens = Vec::new();
    let mut index = 0;
    while let Some(&character) = input.get(index) {
        let next = input.get(index + 1).copied();
        let (token, length) = match character {
            _ if character.is_whitespace() => {
                index += 1;
                continue;
            }
            '(' => (Token::Open, 1),
            ')' => (Token::Close, 1),
            ',' => (Token::Comma, 1),
            '=' => (Token::Operator(Operator::Equal), 1),
            '!' if next == Some('=') => (Token::Operator(Operator::NotEqual), 2),
            '!' => return Err("Invalid operator"),
            '>' if next == Some('=') => (Token::Operator(Operator::GreaterOrEqual), 2),
            '>' => (Token::Operator(Operator::Greater), 1),
            '<' if next == Some('=') => (Token::Operator(Operator::LessOrEqual), 2),
            '<' => (Token::Operator(Operator::Less), 1),
            '/' if next.is_some() => {
                let length = quoted_length(&input[index..]).ok_or("Unterminated regex")?;
                let source = input[index + 1..index + length - 1].iter().collect();
                let flags: String = input[index + length..]
                    .iter()
                    .take_while(|c| c.is_ascii_alphabetic())
                    .collect();
                let length = length + flags.len();
                (Token::Regex { source, flags }, length)
            }
            '\'' | '"' => {
                let length = quoted_length(&input[index..]).ok_or("Unterminated string")?;
                let text = unescape(&input[index + 1..index + length - 1]);
                (Token::String(text), length)
            }
            '-' | '0'..='9' => {
                let length =
                    number_length(input[index..].iter().copied()).ok_or("Invalid number")?;
                let text: String = input[index..index + length].iter().collect();
                let number = text.parse().map_err(|_| "Invalid number")?;
                (Token::Number(number), length)
            }
            'a'..='z' | 'A'..='Z' | '_' => {
                let word: String = input[index..]
                    .iter()
                    .take_while(|c| c.is_ascii_alphanumeric() || **c == '_')
                    .collect();
                let length = word.len();
                (Token::Word(word), length)
            }
            _ => return Err("Invalid character"),
        };
        tokens.push(token);
        index += length;
    }
    Ok(tokens)
}

/// Length up to and including the closing delimiter, which is the same as the first one.
fn quoted_length(input: &[char]) -> Option<usize> {
    let mut index = 1;
    while let Some(character) = input.get(index) {
        match character {
            '\\' => index += 2,
            _ if *character == input[0] => return Some(index + 1),
            _ => index += 1,
        }
    }
    None
}

fn unescape(input: &[char]) -> String {
    let mut characters = input.iter();
    std::iter::from_fn(|| match characters.next()? {
        '\\' => characters.next(),
        character => Some(character),
    })
    .collect()
}

/// The filter goes up to the first `order` or `limit` outside parentheses.
fn filter_length(tokens: &[Token]) -> usize {
    let mut depth = 0;
    tokens
        .iter()
        .position(|token| {
            match token {
                Token::Open => depth += 1,
                Token::Close => depth -= 1,
                Token::Word(word) if depth == 0 => {
                    return ["order", "limit"].contains(&word.to_ascii_lowercase().as_str());
                }
                _ => {}
            }
            false
        })
        .unwrap_or(tokens.len())
}

struct Parser<'a> {
    tokens: std::iter::Peekable<std::slice::Iter<'a, Token>>,
}

impl<'a> Parser<'a> {
    fn new(tokens: &'a [Token]) -> Self {
        Self {
            tokens: tokens.iter().peekable(),
        }
    }

    fn peek(&mut self) -> Option<&'a Token> {
        self.tokens.peek().copied()
    }

    fn next(&mut self) -> Option<&'a Token> {
        self.tokens.next()
    }

    fn eat(&mut self, token: Token) -> bool {
        self.tokens.next_if(|next| **next == token).is_some()
    }

    fn eat_word(&mut self, expected: &str) -> bool {
        self.tokens
            .next_if(
                |next| matches!(next, Token::Word(word) if word.eq_ignore_ascii_case(expected)),
            )
            .is_some()
    }

    fn word(&mut self) -> Result<String> {
        match self.next() {
            Some(Token::Word(word)) => Ok(word.to_ascii_lowercase()),
            _ => Err("Missing identifier"),
        }
    }

    fn or(&mut self, depth: usize) -> Result<Filter> {
        let mut filters = vec![self.and(depth)?];
        while self.eat_word("or") {
            filters.push(self.and(depth)?);
        }
        Ok(single_or(filters, Filter::Or))
    }

    fn and(&mut self, depth: usize) -> Result<Filter> {
        let mut filters = vec![self.not(depth)?];
        while self.eat_word("and") {
            filters.push(self.not(depth)?);
        }
        Ok(single_or(filters, Filter::And))
    }

    fn not(&mut self, depth: usize) -> Result<Filter> {
        if depth > MAX_DEPTH {
            return Err("Query is too complex");
        }
        if self.eat_word("not") {
            return Ok(Filter::Not(Box::new(self.not(depth + 1)?)));
        }
        if self.eat(Token::Open) {
            let filter = self.or(depth + 1)?;
            if !self.eat(Token::Close) {
                return Err("Unbalanced parentheses");
            }
            return Ok(filter);
        }
        self.predicate()
    }

    fn predicate(&mut self) -> Result<Filter> {
        let keyword = self.word().map_err(|_| "Invalid predicate")?;
        if keyword == "is" {
            return Ok(Filter::Is(match self.word()?.as_str() {
                "number" => ValueType::Number,
                "boolean" => ValueType::Boolean,
                "null" => ValueType::Null,
                "json" => ValueType::Json,
                _ => return Err("Invalid type"),
            }));
        }
        let field = field(&keyword).ok_or("Invalid predicate")?;
        let operator = self.operator()?;
        if operator == Operator::In {
            return Ok(Filter::In(field, self.list(field)?));
        }
        let literal = self.literal()?;

        use Operator::*;
        let is_text = matches!(operator, Match | Contains | StartsWith | EndsWith);
        let is_ordering = matches!(operator, Greater | GreaterOrEqual | Less | LessOrEqual);
        if field == Field::Key && is_ordering {
            return Err("Invalid operator for key");
        }
        if matches!(literal, Literal::Regex { .. }) && !is_text {
            return Err("Regex predicates require match");
        }
        if field == Field::Ttl {
            if is_text {
                return Err("Invalid operator for ttl");
            }
            require_integer(&literal)?;
        }
        if operator == Match {
            let regex = match literal {
                Literal::Regex { regex, .. } => regex,
                _ => Regex::new(&literal.text()).map_err(|_| "Invalid regex")?,
            };
            return Ok(Filter::Match(field, regex));
        }
        Ok(Filter::Compare(field, operator, literal))
    }

    fn operator(&mut self) -> Result<Operator> {
        match self.next() {
            None => Err("Missing operator"),
            Some(Token::Operator(operator)) => Ok(*operator),
            Some(Token::Word(word)) => match word.to_ascii_lowercase().as_str() {
                "in" => Ok(Operator::In),
                "match" => Ok(Operator::Match),
                "contains" => Ok(Operator::Contains),
                "startswith" => Ok(Operator::StartsWith),
                "endswith" => Ok(Operator::EndsWith),
                _ => Err("Invalid operator"),
            },
            Some(_) => Err("Invalid operator"),
        }
    }

    fn list(&mut self, field: Field) -> Result<Vec<Literal>> {
        if !self.eat(Token::Open) {
            return Err("Invalid list");
        }
        let mut items = Vec::new();
        loop {
            let literal = self.literal()?;
            if matches!(literal, Literal::Regex { .. }) {
                return Err("Invalid literal");
            }
            if field == Field::Ttl {
                require_integer(&literal)?;
            }
            items.push(literal);
            if self.eat(Token::Close) {
                return Ok(items);
            }
            if !self.eat(Token::Comma) {
                return Err("Invalid list");
            }
        }
    }

    fn literal(&mut self) -> Result<Literal> {
        const RESERVED: [&str; 21] = [
            "and",
            "or",
            "not",
            "key",
            "value",
            "ttl",
            "is",
            "order",
            "by",
            "limit",
            "offset",
            "asc",
            "desc",
            "in",
            "match",
            "contains",
            "startswith",
            "endswith",
            "json",
            "number",
            "boolean",
        ];
        match self.next().ok_or("Missing literal")? {
            Token::Number(number) => Ok(Literal::Number(*number)),
            Token::String(text) => Ok(Literal::String(text.clone())),
            Token::Regex { source, flags } => Ok(Literal::Regex {
                source: source.clone(),
                regex: compile(source, flags)?,
            }),
            Token::Word(word) => match word.to_ascii_lowercase().as_str() {
                "true" => Ok(Literal::Boolean(true)),
                "false" => Ok(Literal::Boolean(false)),
                "null" => Ok(Literal::Null),
                lower if RESERVED.contains(&lower) => Err("Invalid literal"),
                _ => Ok(Literal::String(word.clone())),
            },
            _ => Err("Invalid literal"),
        }
    }
}

/// Accepts the flags JavaScript does; `d`, `g` and `y` make no difference to a plain test.
fn compile(source: &str, flags: &str) -> Result<Regex> {
    let mut seen = String::new();
    for flag in flags.chars() {
        if !"dgimsuvy".contains(flag) || seen.contains(flag) {
            return Err("Invalid regex");
        }
        seen.push(flag);
    }
    if seen.contains('u') && seen.contains('v') {
        return Err("Invalid regex");
    }
    Regex::with_flags(source, Flags::from(flags)).map_err(|_| "Invalid regex")
}

fn single_or(mut filters: Vec<Filter>, combine: fn(Vec<Filter>) -> Filter) -> Filter {
    if filters.len() == 1 {
        filters.remove(0)
    } else {
        combine(filters)
    }
}

fn field(name: &str) -> Option<Field> {
    match name {
        "key" => Some(Field::Key),
        "value" => Some(Field::Value),
        "ttl" => Some(Field::Ttl),
        _ => None,
    }
}

fn integer(number: f64) -> Option<usize> {
    (number.fract() == 0.0).then_some(number as usize)
}

fn require_integer(literal: &Literal) -> Result<()> {
    match literal {
        Literal::Number(number) if number.fract() == 0.0 => Ok(()),
        _ => Err("TTL requires integer values"),
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    #[derive(Deserialize)]
    struct Fixture {
        entries: Vec<(String, String, Option<u64>)>,
        cases: Vec<Case>,
    }

    #[derive(Deserialize, Default)]
    #[serde(rename_all = "camelCase", default)]
    struct Case {
        query: String,
        error: Option<String>,
        order: Option<(String, String)>,
        limit: Option<usize>,
        offset: Option<usize>,
        numeric_order: bool,
        matches: Vec<bool>,
        key_only: Vec<Option<bool>>,
    }

    /// The expectations were produced by the original parser, `src/api/utils/keyQuery.ts`.
    #[test]
    fn agrees_with_the_original_implementation() {
        let fixture: Fixture =
            serde_json::from_str(include_str!("../tests/fixtures/key_query.json")).unwrap();
        for case in fixture.cases {
            let text = &case.query;
            let query = match (Query::parse(text), &case.error) {
                (Ok(query), None) => query,
                (Err(error), Some(expected)) => {
                    let expected = expected.replace("Identificador ausente", "Missing identifier");
                    assert_eq!(error, expected, "{text}");
                    continue;
                }
                (result, _) => panic!("{text}: {:?}, expected {:?}", result.err(), case.error),
            };
            let order = query.order.map(|order| {
                let direction = if order.descending { "desc" } else { "asc" };
                (
                    format!("{:?}", order.field).to_lowercase(),
                    direction.to_owned(),
                )
            });
            assert_eq!(order, case.order, "{text}");
            assert_eq!(query.limit, case.limit, "{text}");
            assert_eq!(query.offset, case.offset, "{text}");
            assert_eq!(
                query.orders_values_as_numbers(),
                case.numeric_order,
                "{text}"
            );

            for (index, (key, value, ttl)) in fixture.entries.iter().enumerate() {
                let matches = |details: Option<Details>| match &query.filter {
                    Some(filter) => filter.matches(key, details.as_ref()),
                    None => Some(true),
                };
                let details = Details { value, ttl: *ttl };
                assert_eq!(
                    matches(Some(details)),
                    Some(case.matches[index]),
                    "{text}: {key}"
                );
                assert_eq!(matches(None), case.key_only[index], "{text}: {key} alone");
            }
        }
    }

    #[test]
    fn rejects_what_would_break_later() {
        // The original only failed while evaluating these.
        assert_eq!(Query::parse("key match '['").err(), Some("Invalid regex"));
        for deep in ["(".repeat(100_000), "not ".repeat(100_000)] {
            assert_eq!(Query::parse(&deep).err(), Some("Query is too complex"));
        }
        let long = vec!["key = a"; 50_000].join(" or ");
        let query = Query::parse(&long).unwrap();
        assert_eq!(query.filter.unwrap().matches("b", None), Some(false));
    }
}
