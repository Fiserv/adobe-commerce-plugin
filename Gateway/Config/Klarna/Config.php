<?php
namespace Fiserv\Payments\Gateway\Config\Klarna;

class Config extends \Magento\Payment\Gateway\Config\Config
{
	const CODE = 'fiserv_klarna';
	const VAULT_CODE = 'fiserv_klarna_vault';
	const KEY_ACTIVE = 'payment_active';
	const KEY_BUTTON_THEME = 'klarna_button_theme';
	const KEY_BUTTON_SHAPE = 'klarna_button_shape';
	const KEY_LOGO_ALIGNMENT = 'klarna_logo_alignment';

	const DEFAULT_BUTTON_THEME = 'default';
	const DEFAULT_BUTTON_SHAPE = 'default';
	const DEFAULT_LOGO_ALIGNMENT = 'default';

	/**
	 * Constructor
	 *
	 * @param \Magento\Framework\App\Config\ScopeConfigInterface $scopeConfig
	 * @param string|null $methodCode
	 * @param string $pathPattern
	 * @param \Magento\Framework\Serialize\Serializer\Json|null $serializer
	 */
	public function __construct(
		\Magento\Framework\App\Config\ScopeConfigInterface $scopeConfig,
		$methodCode = self::CODE,
		$pathPattern = self::DEFAULT_PATH_PATTERN,
		?\Magento\Framework\Serialize\Serializer\Json $serializer = null
	) {
		parent::__construct($scopeConfig, $methodCode, $pathPattern);
	}

	/**
	 * Is Klarna active
	 *
	 * @param int|null $storeId
	 * @return bool
	 */
	public function isActive($storeId = null): bool
	{
		return !empty($this->getValue(self::KEY_ACTIVE, $storeId));
	}

	/**
	 * Get Klarna button theme
	 *
	 * @param int|null $storeId
	 * @return string
	 */
	public function getButtonTheme($storeId = null): string
	{
		return $this->getValue(self::KEY_BUTTON_THEME, $storeId) ?: self::DEFAULT_BUTTON_THEME;
	}

	/**
	 * Get Klarna button shape
	 *
	 * @param int|null $storeId
	 * @return string
	 */
	public function getButtonShape($storeId = null): string
	{
		return $this->getValue(self::KEY_BUTTON_SHAPE, $storeId) ?: self::DEFAULT_BUTTON_SHAPE;
	}

	/**
	 * Get Klarna logo alignment
	 *
	 * @param int|null $storeId
	 * @return string
	 */
	public function getLogoAlignment($storeId = null): string
	{
		return $this->getValue(self::KEY_LOGO_ALIGNMENT, $storeId) ?: self::DEFAULT_LOGO_ALIGNMENT;
	}
}
