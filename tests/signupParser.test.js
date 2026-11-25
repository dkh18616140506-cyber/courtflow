import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSignUpText } from '../src/core/signupParser.js';

test('标准微信接龙跳标题、洗姓名、展开带人并识别性别', () => {
  const result = parseSignUpText('#接龙\n周五羽球 19:00 体育馆\n1. 林羽\n2. 陈晨+1\n3. 苏婉(女)\n4、阿杰 晚到');
  assert.deepEqual(result.players.map((player) => player.name), ['林羽', '陈晨', '陈晨+1', '苏婉', '阿杰']);
  assert.equal(result.players.length, 5);
  assert.equal(result.players[3].gender, 'F');
  assert.equal(result.players[0].gender, 'U');
  assert.equal(result.ignoredLines.length, 2);
  assert.deepEqual(result.warnings, []);
});

test('支持多种行首编号、男女标记与尾部括号备注', () => {
  const result = parseSignUpText('1 林一\n⑤ 王五♂\n（6）赵六(男)晚到\n7) 小七女\n8. 林八（女）\n9、钱九♀（带球）');
  assert.deepEqual(result.players.map((player) => player.name), ['林一', '王五', '赵六', '小七', '林八', '钱九']);
  assert.deepEqual(result.players.map((player) => player.gender), ['U', 'M', 'M', 'F', 'F', 'F']);
});

test('支持 +2 与带 1 人展开并生成独立球员', () => {
  const result = parseSignUpText('1. 张三 +2\n2. 李四带1人');
  assert.deepEqual(result.players.map((player) => player.name), ['张三', '张三+1', '张三+2', '李四', '李四+1']);
  assert.deepEqual(result.players.map((player) => player.joinOrder), [1, 2, 3, 4, 5]);
});

test('空行、纯标点、公告与重复名均优雅处理', () => {
  const result = parseSignUpText('\n---\n时间：周五晚上\n地点：体育馆\n1. 林羽\n\n2. 林羽\n3. 🏸\n4. 陈晨');
  assert.deepEqual(result.players.map((player) => player.name), ['林羽', '陈晨']);
  assert.equal(result.players.some((player) => !player.name), false);
  assert.ok(result.ignoredLines.includes('---'));
  assert.match(result.warnings.join(''), /去重 1/);
});

test('最多保留 13 人并返回明确超员警告', () => {
  const input = Array.from({ length: 15 }, (_, index) => `${index + 1}. 球友${index + 1}`).join('\n');
  const result = parseSignUpText(input);
  assert.equal(result.players.length, 13);
  assert.equal(result.players[0].id, 'p1');
  assert.equal(result.players.at(-1).id, 'p13');
  assert.match(result.warnings.join(''), /最多支持 13 人/);
  assert.match(result.warnings.join(''), /2 人/);
});

test('异常长名按字符截断到 12 字且不产生空名字', () => {
  const result = parseSignUpText('1. 这是一个明显超过十二个字符的异常长名字🏸\n2. ，，，');
  assert.equal(Array.from(result.players[0].name).length, 12);
  assert.equal(result.players.length, 1);
  assert.match(result.warnings.join(''), /截断/);
  assert.equal(parseSignUpText(null).players.length, 0);
});
