'use strict';

function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const STATUS_TITLES = {
  generating: '正在回答',
  complete: '已完成',
  failed: '回答失败',
  cancelled: '已停止',
  interrupted: '上次回答中断',
};

const MarkdownExporter = {
  export(conversation, messages, options = {}) {
    const includeReasoning = options.includeReasoning !== false;
    const lines = [];
    lines.push(`# ${conversation.title}`);
    lines.push('');
    lines.push(`- 更新时间：${formatDate(conversation.updatedAt)}`);
    lines.push('- 导出自：CornerTalk');
    lines.push('');
    for (const message of messages) {
      if (message.role === 'divider') {
        lines.push('---');
        lines.push('*已开启新上下文*');
        lines.push('');
      } else if (message.role === 'user') {
        lines.push('## 你');
        lines.push('');
        if (message.attachments && message.attachments.length) {
          lines.push(message.attachments.map((item) => `![${item.filename}](${item.filename})`).join(' '));
          lines.push('');
        }
        if (message.content) {
          lines.push(message.content);
          lines.push('');
        }
      } else if (message.role === 'assistant') {
        lines.push(`## CornerTalk (\`${message.actualModel}\`)`);
        lines.push('');
        if (includeReasoning && message.reasoning && message.reasoning.trim()) {
          lines.push('<details>');
          lines.push('<summary>深度思考</summary>');
          lines.push('');
          lines.push(message.reasoning);
          lines.push('');
          lines.push('</details>');
          lines.push('');
        }
        if (message.content) {
          lines.push(message.content);
          lines.push('');
        }
        if (message.status !== 'complete') {
          lines.push(`> 状态：${STATUS_TITLES[message.status] || message.status}`);
          lines.push('');
        }
      }
    }
    return `${lines.join('\n').replace(/^\n+|\n+$/g, '')}\n`;
  },
};

module.exports = { MarkdownExporter, formatDate };
