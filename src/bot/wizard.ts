import { registerApp } from '@larksuiteoapi/node-sdk';
import qrcode from 'qrcode-terminal';
import type { AppConfig, TenantBrand } from '../config/schema';

export async function runRegistrationWizard(): Promise<AppConfig> {
  console.log('\n未检测到飞书应用配置，进入扫码创建向导。\n');

  const result = await registerApp({
    source: 'lark-channel-bridge',
    onQRCodeReady: (info) => {
      console.log('请用飞书 App 扫描以下二维码完成应用创建：\n');
      qrcode.generate(info.url, { small: true });
      const mins = Math.max(1, Math.round(info.expireIn / 60));
      console.log(`\n二维码有效期：约 ${mins} 分钟`);
      console.log(`也可以直接在浏览器打开：${info.url}\n`);
    },
    onStatusChange: (info) => {
      if (info.status === 'domain_switched') {
        console.log('识别到国际版租户，已切换到 larksuite.com 域名。');
      } else if (info.status === 'slow_down') {
        console.log('轮询速度过快，已自动降速。');
      }
    },
  });

  const tenant: TenantBrand = result.user_info?.tenant_brand ?? 'feishu';
  const operatorOpenId = result.user_info?.open_id;

  console.log('\n✓ 应用创建成功');
  console.log(`  App ID:  ${result.client_id}`);
  console.log(`  Tenant:  ${tenant}`);

  const cfg: AppConfig = {
    accounts: {
      app: {
        id: result.client_id,
        secret: result.client_secret,
        tenant,
      },
    },
  };

  // Bootstrap the QR scanner as the initial owner — both admin and the only
  // initial entry in `allowedUsers`. Under fail-secure access defaults
  // (schema.ts: empty lists = deny), this seed is what lets the operator
  // reach their own bot after registration; without it the bot would refuse
  // every message including the operator's own DMs. `allowedChats` stays
  // empty (no group permitted until /config adds one) — p2p is gated by
  // allowedUsers + admin bypass and is unaffected by this list.
  if (!operatorOpenId) {
    // Fail-secure: no open_id means no one can pass the user gate.
    // Refuse to persist a half-baked config; the caller catches and prompts retry.
    throw new Error(
      '扫码成功但未拿到 open_id（user_info.open_id 为空）。\n' +
        '没有 open_id 无法把你设为 bot 管理员，bot 启动后任何人都没法用它。\n' +
        '请重新跑 `lark-channel-bridge run` 重试扫码。',
    );
  }
  cfg.preferences = {
    access: {
      admins: [operatorOpenId],
      allowedUsers: [operatorOpenId],
    },
  };
  console.log(`  Owner:   ${operatorOpenId} (你自己，已设为管理员 + 唯一可访问用户)`);
  console.log(
    '           其他人想用 bot：在飞书 DM bot 发 /config，在「用户白名单」里加他们的 open_id。',
  );

  console.log('');
  return cfg;
}
