-- Gateway defaults without deployment-specific channels, accounts, prices, or keys.

INSERT INTO public.options ("key", "value")
SELECT "key", "value" FROM jsonb_populate_recordset(NULL::public.options, $seed$
[
  {
    "key": "CheckSensitiveEnabled",
    "value": "false"
  },
  {
    "key": "CheckSensitiveOnPromptEnabled",
    "value": "false"
  },
  {
    "key": "ConversationLogEnabled",
    "value": "true"
  },
  {
    "key": "SensitiveWords",
    "value": ""
  },
  {
    "key": "general_setting.quota_display_type",
    "value": "CNY"
  },
  {
    "key": "theme.frontend",
    "value": "default"
  }
]
$seed$);

