<?php
/**
 * Copyright © Magento, Inc. All rights reserved.
 * See COPYING.txt for license details.
 */
namespace Fiserv\Payments\Gateway\Request\PayPal\Fastlane\Composite;

use Fiserv\Payments\Gateway\Request\CommerceHub\Composite\ChCompositeBase;
use Fiserv\Payments\Gateway\Request\CommerceHub\AmountDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\SessionSourceDataBuilder;
use Fiserv\Payments\Gateway\Request\PayPal\Fastlane\TokenSourceDataBuilder;
use Fiserv\Payments\Gateway\Request\PayPal\Fastlane\TransactionDetailsDataBuilder;
use Fiserv\Payments\Gateway\Request\PayPal\Fastlane\ProviderCredentialsDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\TransactionInteractionDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\MerchantDetailsDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\BillingAddressDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\CustomerDataBuilder;
use Magento\Framework\ObjectManager\TMapFactory;
use Fiserv\Payments\Logger\MultiLevelLogger;
use Fiserv\Payments\Gateway\Config\CommerceHub\Config;
use Fiserv\Payments\Gateway\Request\CommerceHub\ThreeDSecureDataBuilder;

/**
 * Class TokenSaleComposite
 */
class TokenSaleComposite extends ChCompositeBase
{
	const ENDPOINT = "v1/sessions/completions";

	/**
	 * @var MultiLevelLogger
	 */
	private $logger;

	private $chConfig;

	/**
	 * @param MultiLevelLogger $logger
	 * @param TMapFactory $tmapFactory
	 * @param array $builders
	 */
	public function __construct(
		MultiLevelLogger $logger, 
		TMapFactory $tmapFactory, 
		Config $chConfig,
		array $builders = [])
	{
		parent::__construct($tmapFactory, $builders);
		$this->logger = $logger;
		$this->chConfig = $chConfig;
	}

	/**
	 * @inheritdoc
	 */
	public function build(array $buildSubject)
	{

		$result = parent::build($buildSubject);
		$txnDetails = $result[TransactionDetailsDataBuilder::TXN_DETAILS_KEY];
		$orderIncrementId = $txnDetails->getMerchantOrderId() ?? "";
		$this->logger->logInfo(1, "Initiating Fastlane Token Sale Transaction (Sessions API)", "Order ID: $orderIncrementId");

		$payload = [
			'session' => ['sessionId' => $result[SessionSourceDataBuilder::SESSION_SOURCE_KEY]->getSessionId()],
			'source' => $result[TokenSourceDataBuilder::TOKEN_SOURCE_KEY],
			'amount' => $result[AmountDataBuilder::AMOUNT_KEY],
			'transactionDetails' => $txnDetails,
			'transactionInteraction' => $result[TransactionInteractionDataBuilder::TXN_INTERACTION_KEY],
			'merchantDetails' => $result[MerchantDetailsDataBuilder::MERCHANT_DETAILS_KEY],
			'billingAddress' => $result[BillingAddressDataBuilder::BILLING_ADDRESS_KEY],
			'customer' => $result[CustomerDataBuilder::CUSTOMER_KEY],
			'providerCredentials' => [$result[ProviderCredentialsDataBuilder::PROVIDER_CREDENTIALS_KEY]],
		];

		return [
			self::REQUEST_KEY => $payload,
			self::ENDPOINT_KEY => self::ENDPOINT,
			self::ORDER_INCREMENT_ID_KEY => $orderIncrementId
		];
	}
}
