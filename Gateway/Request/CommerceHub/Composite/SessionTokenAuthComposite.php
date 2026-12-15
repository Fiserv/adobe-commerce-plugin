<?php
namespace Fiserv\Payments\Gateway\Request\CommerceHub\Composite;

use Fiserv\Payments\Gateway\Request\CommerceHub\Composite\ChCompositeBase;
use Fiserv\Payments\Gateway\Request\CommerceHub\AmountDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\TokenSourceDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\TransactionDetailsDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\TransactionInteractionDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\MerchantDetailsDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\BillingAddressDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\CustomerDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\StoredCredentialsDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\ThreeDSecureDataBuilder;
use Fiserv\Payments\Gateway\Request\CommerceHub\AdditionalDataCommonDataBuilder;
use Magento\Framework\ObjectManager\TMapFactory;
use Fiserv\Payments\Logger\MultiLevelLogger;
use Fiserv\Payments\Gateway\Config\CommerceHub\Config;

class SessionTokenAuthComposite extends ChCompositeBase
{
	const ENDPOINT = "v1/sessions/completions";
	const PAYMENTS_ENDPOINT = "v1/payments/authorizations";

	private $logger;
	private $chConfig;

	public function __construct(
		MultiLevelLogger $logger,
		TMapFactory $tmapFactory,
		Config $chConfig,
		array $builders = []
	) {
		parent::__construct($tmapFactory, $builders);
		$this->logger = $logger;
		$this->chConfig = $chConfig;
	}

	public function build(array $buildSubject)
	{
		$result = parent::build($buildSubject);

		$txnDetails = $result[TransactionDetailsDataBuilder::TXN_DETAILS_KEY];
		$orderIncrementId = $txnDetails->getMerchantOrderId() ?? "";
		$this->logger->logInfo(1, "Initiating Token Auth Transaction (Sessions API)", "Order ID: $orderIncrementId");

		$payload = [
			'source' => $result[TokenSourceDataBuilder::TOKEN_SOURCE_KEY],
			'amount' => $result[AmountDataBuilder::AMOUNT_KEY],
			'transactionDetails' => $txnDetails,
			'transactionInteraction' => $result[TransactionInteractionDataBuilder::TXN_INTERACTION_KEY],
			'merchantDetails' => $result[MerchantDetailsDataBuilder::MERCHANT_DETAILS_KEY],
			'billingAddress' => $result[BillingAddressDataBuilder::BILLING_ADDRESS_KEY],
			'customer' => $result[CustomerDataBuilder::CUSTOMER_KEY],
		];

		// CVV-enabled vault checkouts carry the SDK session at the top level and complete on the
		// Sessions API; without a session the token goes straight to the Payments API
		$endpoint = self::PAYMENTS_ENDPOINT;
		if (isset($result[TokenSourceDataBuilder::SESSION_ID_KEY])) {
			$payload = ['session' => ['sessionId' => $result[TokenSourceDataBuilder::SESSION_ID_KEY]]] + $payload;
			$endpoint = self::ENDPOINT;
		}

		if (isset($result[StoredCredentialsDataBuilder::STORED_CREDENTIALS_KEY])) {
			$payload['storedCredentials'] = $result[StoredCredentialsDataBuilder::STORED_CREDENTIALS_KEY];
		}

		// billPaymentType required on subsequent stored-credential transactions (see AdditionalDataCommonDataBuilder)
		if (isset($result[AdditionalDataCommonDataBuilder::ADDITIONAL_DATA_COMMON_KEY])) {
			$payload['additionalDataCommon'] = $result[AdditionalDataCommonDataBuilder::ADDITIONAL_DATA_COMMON_KEY];
		}

		// 3D Secure can be enabled but not run (e.g. admin panel order creation)
		if ($this->chConfig->isThreeDSEnabled() && isset($result[ThreeDSecureDataBuilder::KEY_3DS_DATA]))
		{
			$payload['additionalData3DS'] = $result[ThreeDSecureDataBuilder::KEY_3DS_DATA];
		}

		return [
			self::REQUEST_KEY => $payload,
			self::ENDPOINT_KEY => $endpoint,
			self::ORDER_INCREMENT_ID_KEY => $orderIncrementId,
		];
	}
}

